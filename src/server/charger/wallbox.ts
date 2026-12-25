import type { ChargerState, ChargerStatus } from '../../shared/types.ts';
import type { OcppOptions } from '../contracts.ts';
import { chargingProfile, command, CONNECTOR, SETUP, type Peer } from './commands.ts';
import { isOld, OLD_MS, readMeterValues, type MeterValue } from './meterValues.ts';
import { PauseWatch } from './pauseWatch.ts';
import { isIdle, Transactions } from './transaction.ts';

interface StatusParams { connectorId: number; status: string; timestamp?: string }
interface StartParams { meterStart: number; timestamp: string }
interface StopParams { transactionId: number; meterStop: number; timestamp: string }
interface MeterParams { connectorId: number; transactionId?: number; meterValue: MeterValue[] }

const RESET_EVERY_MS = 10 * 60_000;
const ACCEPTED_TAG = { idTagInfo: { status: 'Accepted' } };
const now = () => new Date().toISOString();

/** 'SuspendedEVSE' → 'suspendedEVSE'; a reserved connector cannot be used by us. */
function chargerStatus(status: string): ChargerStatus {
  if (status === 'Reserved') return 'unavailable';
  return (status[0].toLowerCase() + status.slice(1)) as ChargerStatus;
}

/** The one connected charger: what it reports and what we want from it. */
export class Wallbox {
  private peer: Peer | null = null;
  private status: ChargerStatus = 'offline';
  private powerW = 0;
  private currentA = 0;
  private wantedA: number | null = null;   // null until the first setCurrent
  private syncedA: number | null = null;   // accepted on this connection
  private offeredA = 0;
  private powerAt = 0;                     // receipt time of the last power value
  private stoppedByUs = false;             // then a restart is ours to make, without replugging
  private resetAt: number | null = null;
  private clockWarned = false;
  private readonly pause = new PauseWatch();
  private queue: Promise<void> = Promise.resolve();
  private readonly transactions: Transactions;
  private idTag: string;
  private stationId: string | undefined;

  constructor(options: OcppOptions) {
    this.transactions = new Transactions(options.sessions);
    this.idTag = options.idTag;
    this.stationId = options.stationId;
  }

  /**
   * New settings count from the next connection and the next start. A connected charger is kept:
   * dropping it would leave it charging at its last limit.
   */
  identify({ stationId, idTag }: { stationId: string; idTag: string }): void {
    this.stationId = stationId || undefined;
    this.idTag = idTag;
  }

  connectedId(): string | null {
    return this.peer?.identity ?? null;
  }

  accepts(identity: string): boolean {
    if (this.stationId) return identity === this.stationId;
    return identity !== '' && (this.peer === null || identity === this.peer.identity);
  }

  state(): ChargerState {
    const { status, powerW, currentA } = this;
    const offeredA = this.peer ? this.offeredA : 0;
    const powerAt = status === 'charging' ? this.powerAt : Date.now();   // not charging: known to be 0
    return { status, powerW, powerAt, currentA, offeredA, sessionWh: this.transactions.sessionWh };
  }

  setCurrent(amps: number): Promise<void> {
    this.wantedA = Number.isFinite(amps) ? Math.max(0, Math.floor(amps)) : 0;
    if (this.wantedA > 0) this.pause.reset();
    return this.sync();
  }

  attach(peer: Peer): void {
    const previous = this.peer;
    this.peer = peer;
    this.status = 'unavailable';
    this.syncedA = null;
    this.pause.reset();
    previous?.close({ force: true }).catch((error) => console.warn('ocpp: closing old connection', error));
    this.listen(peer);
    peer.once('close', () => this.detach(peer));
    console.log('ocpp: charger connected');
    void this.sync().then(() => this.configure(peer));
  }

  private detach(peer: Peer): void {
    if (this.peer !== peer) return;
    this.peer = null;
    this.status = 'offline';
    this.powerW = 0;
    this.currentA = 0;
    this.syncedA = null;
    this.pause.reset();
    console.log('ocpp: charger disconnected');
  }

  private async configure(peer: Peer): Promise<void> {
    for (const [method, params, fallback] of SETUP) {
      if (this.peer !== peer) return;
      if (!(await command(peer, method, params)) && fallback) await command(peer, method, fallback);
    }
  }

  /** One change at a time, so a session is never started ahead of its limit. */
  private sync(): Promise<void> {
    this.queue = this.queue
      .then(() => this.apply())
      .catch((error) => console.error('ocpp: applying the limit failed', error));
    return this.queue;
  }

  private syncSoon(): void {
    setImmediate(() => void this.sync());   // after our answer has gone out
  }

  private wantsStart(): boolean {
    const waiting = this.status === 'preparing' || (this.status === 'finishing' && this.stoppedByUs);
    return waiting && (this.wantedA ?? 0) > 0 && this.transactions.openId === null;
  }

  private async apply(): Promise<void> {
    const { peer, wantedA } = this;
    if (!peer || wantedA === null) return;
    // Re-send before every start, and when the car draws more than we allowed.
    const overdrawn = wantedA > 0 && this.currentA > wantedA + 1;
    if (this.syncedA !== wantedA || overdrawn || this.wantsStart()) await this.sendLimit(peer, wantedA);
    // A newer setCurrent or connection has its own turn queued.
    if (this.peer !== peer || this.wantedA !== wantedA) return;
    if (wantedA === 0) await this.stopUnlessPaused(peer);
    else if (this.syncedA === wantedA && this.wantsStart()) {
      await command(peer, 'RemoteStartTransaction', { connectorId: CONNECTOR, idTag: this.idTag });
    }
  }

  /** 0 A must never charge: when the profile cannot do it, end the transaction, then reset. */
  private async stopUnlessPaused(peer: Peer): Promise<void> {
    if (this.syncedA === 0) this.pause.accepted();   // the first time starts the grace period
    const stuck = this.pause.stuck(this.status === 'charging');
    const transactionId = this.transactions.openId;
    const disobeyed = this.syncedA !== 0 || this.pause.ignored || stuck;
    // A stop that was tried and left it charging for a minute is not tried again.
    if (transactionId !== null && disobeyed && !(stuck && this.pause.stopTried)) {
      await this.remoteStop(peer, transactionId);
      return;
    }
    if (stuck && !this.pause.stopPending) await this.softReset(peer);
  }

  private async remoteStop(peer: Peer, transactionId: number): Promise<void> {
    console.warn('ocpp: 0 A not obeyed, stopping the transaction');
    this.stoppedByUs = true;
    this.pause.stopSent();
    await command(peer, 'RemoteStopTransaction', { transactionId });
  }

  /** The last resort: a soft reset ends the charge and leaves the box waiting for authorisation. */
  private async softReset(peer: Peer): Promise<void> {
    if (this.peer !== peer || this.wantedA !== 0) return;
    if (this.resetAt !== null && Date.now() - this.resetAt < RESET_EVERY_MS) return;
    this.resetAt = Date.now();
    this.stoppedByUs = true;
    console.error('ocpp: STILL CHARGING AT A 0 A LIMIT, sending a soft Reset to the wallbox');
    await command(peer, 'Reset', { type: 'Soft' });
  }

  private async sendLimit(peer: Peer, amps: number): Promise<void> {
    this.syncedA = null;
    const accepted = await command(peer, 'SetChargingProfile', chargingProfile(amps));
    if (!accepted || this.peer !== peer) return;
    this.syncedA = amps;
    this.offeredA = amps;
  }

  /** Status notifications are live, so their timestamp shows how far the charger's clock is off. */
  private checkClock(timestamp: string | undefined): void {
    if (this.clockWarned || !timestamp) return;
    const offMs = Date.parse(timestamp) - Date.now();
    if (Math.abs(offMs) <= OLD_MS) return;
    this.clockWarned = true;
    console.warn(`ocpp: the charger's clock is off by ${Math.round(offMs / 1000)} s; readings dated over ${OLD_MS / 1000} s ago are ignored`);
  }

  private onStatus({ connectorId, status, timestamp }: StatusParams): object {
    if (connectorId !== CONNECTOR) return {};
    this.checkClock(timestamp);
    const previous = this.status;
    this.status = chargerStatus(status);
    // Until the first MeterValues, 0 W is what we know, as of now.
    if (this.status === 'charging' && previous !== 'charging') this.powerAt = Date.now();
    if (this.status !== 'charging') {
      this.powerW = 0;
      this.currentA = 0;
      this.powerAt = 0;
    }
    if (this.status === 'available') this.stoppedByUs = false;
    this.transactions.follow(this.status);
    this.syncSoon();
    return {};
  }

  private onMeterValues({ connectorId, transactionId, meterValue }: MeterParams): object {
    const live = meterValue.filter(({ timestamp }) => !isOld(timestamp));
    if (connectorId !== CONNECTOR || live.length === 0) return {};
    const { powerW, currentA, energyWh } = readMeterValues(live);
    if (powerW !== undefined) this.powerAt = Date.now();
    this.powerW = powerW ?? this.powerW;
    this.currentA = currentA ?? this.currentA;
    this.pause.sample({ powerW, currentA });
    if (this.pause.ignored) this.syncSoon();
    if (transactionId !== undefined && !isIdle(this.status)) this.transactions.adopt(transactionId);
    if (energyWh !== undefined) this.transactions.reading(energyWh);
    return {};
  }

  private onStart({ meterStart, timestamp }: StartParams): object {
    const at = Date.parse(timestamp);
    const old = isOld(timestamp);
    // From the offline queue while nothing is running. An old start during a charge may be its own.
    if (old && isIdle(this.status)) return { transactionId: this.transactions.past(at, meterStart), ...ACCEPTED_TAG };
    const transactionId = this.transactions.start(at, meterStart);
    if (!old) {
      this.stoppedByUs = false;
      this.pause.reset();
    }
    this.syncSoon();
    return { transactionId, ...ACCEPTED_TAG };
  }

  private onStop({ transactionId, meterStop, timestamp }: StopParams): object {
    this.transactions.stop(transactionId, Date.parse(timestamp), meterStop);
    return ACCEPTED_TAG;
  }

  /** Params are already validated against the OCPP schemas (strict mode). */
  private listen(peer: Peer): void {
    const handlers: Record<string, (params: never) => object> = {
      BootNotification: () => ({ status: 'Accepted', currentTime: now(), interval: 300 }),
      Heartbeat: () => ({ currentTime: now() }),
      Authorize: () => ACCEPTED_TAG,
      DataTransfer: () => ({ status: 'UnknownVendorId' }),
      StatusNotification: (params: StatusParams) => this.onStatus(params),
      MeterValues: (params: MeterParams) => this.onMeterValues(params),
      StartTransaction: (params: StartParams) => this.onStart(params),
      StopTransaction: (params: StopParams) => this.onStop(params),
    };
    for (const [method, handler] of Object.entries(handlers)) {
      peer.handle(method, async ({ params }) => {
        try {
          return handler(params as never);
        } catch (error) {
          console.error(`ocpp: handling ${method} failed`, error);
          throw error;
        }
      });
    }
    peer.on('strictValidationFailure', ({ method, error }) => console.warn(`ocpp: invalid ${method}: ${error.message}`));
  }
}
