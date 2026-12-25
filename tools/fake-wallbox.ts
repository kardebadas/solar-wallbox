/**
 * An OCPP 1.6J client that behaves like the wallbox, for development and tests.
 * Usage: node tools/fake-wallbox.ts [url] [stationId]
 */
import { RPCClient } from 'ocpp-rpc';

type Params = Record<string, unknown>;
interface Profile { csChargingProfiles: { chargingSchedule: { chargingSchedulePeriod: { limit: number }[] } } }

const UNPROFILED_A = 32;   // what the real box offers until it has a profile
const VOLTAGE = 230;
const STUCK_A = 6;           // what it keeps drawing when it `ignoresZero`
const connectorId = 1;
const now = () => new Date().toISOString();

export class FakeWallbox {
  /** Commands received, in order. */
  readonly received: { method: string; params: Params }[] = [];
  /** Commands to answer with `Rejected`. */
  readonly rejects = new Set<string>();
  /** Accepts profiles but keeps drawing as before. */
  ignoresProfiles = false;
  /** Accepts a 0 A limit, stays `Charging` and keeps drawing 6 A, as seen on the real box. */
  ignoresZero = false;
  /** Starts charging but keeps StartTransaction back, as behind a long offline queue. */
  holdsStart = false;
  limitA: number | null = null;
  status = 'Available';
  transactionId: number | null = null;
  meterWh = 1000;
  private client: InstanceType<typeof RPCClient> | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly url: string;
  private readonly stationId: string;

  constructor(url: string, stationId = 'FAKE001') {
    this.url = url;
    this.stationId = stationId;
  }

  private get allowedA(): number {
    return this.limitA ?? UNPROFILED_A;
  }

  get currentA(): number {
    if (this.status !== 'Charging') return 0;
    return this.allowedA === 0 && this.ignoresZero ? STUCK_A : this.allowedA;
  }

  private chargingStatus(): string {
    return this.allowedA === 0 && !this.ignoresZero ? 'SuspendedEVSE' : 'Charging';
  }

  /** Also reconnects: the plug, profile and transaction survive, as in the real box. */
  async connect(reconnect = false): Promise<void> {
    const options = { endpoint: this.url, identity: this.stationId, protocols: ['ocpp1.6'], strictMode: true, reconnect };
    const client = new RPCClient(options as ConstructorParameters<typeof RPCClient>[0]);
    this.client = client;
    this.listen(client);
    await client.connect();
    await this.call('BootNotification', { chargePointVendor: 'Fake', chargePointModel: 'Wallbox' });
    await this.sendStatus(this.status);
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.client?.close();
  }

  call(method: string, params: Params): Promise<unknown> {
    if (!this.client) throw new Error('fake wallbox: not connected');
    return this.client.call(method, params);
  }

  sendStatus(status: string): Promise<unknown> {
    this.status = status;
    return this.call('StatusNotification', { connectorId, errorCode: 'NoError', status });
  }

  plugIn(): Promise<unknown> {
    return this.sendStatus('Preparing');
  }

  async stopTransaction(): Promise<void> {
    if (this.transactionId === null) return;
    await this.call('StopTransaction', { transactionId: this.transactionId, meterStop: this.meterWh, timestamp: now() });
    this.transactionId = null;
  }

  async unplug(): Promise<void> {
    await this.stopTransaction();
    await this.sendStatus('Available');
  }

  async startTransaction(): Promise<void> {
    const params = { connectorId, idTag: 'fake', meterStart: this.meterWh, timestamp: now() };
    const answer = (await this.call('StartTransaction', params)) as { transactionId: number };
    this.transactionId = answer.transactionId;
    await this.sendStatus(this.chargingStatus());
  }

  /** One entry of the offline queue: days old, 0 W, under a transaction id the server never issued. */
  sendOldMeterValues(transactionId = 999): Promise<unknown> {
    const sampledValue = [
      { measurand: 'Power.Active.Import', unit: 'W', value: '0', phase: 'L1', format: 'Raw', location: 'Outlet' },
      { measurand: 'Current.Import', unit: 'A', value: '0', phase: 'L1', format: 'Raw', location: 'Outlet' },
      { measurand: 'Energy.Active.Import.Register', unit: 'Wh', value: '5', format: 'Raw', location: 'Outlet' },
    ];
    const timestamp = new Date(Date.now() - 3 * 86_400_000).toISOString();
    return this.call('MeterValues', { connectorId, transactionId, meterValue: [{ timestamp, sampledValue }] });
  }

  sendMeterValues(): Promise<unknown> {
    const sample = (measurand: string, unit: string, value: number) => ({ measurand, unit, value: String(value) });
    const sampledValue = [
      sample('Power.Active.Import', 'W', this.currentA * VOLTAGE),
      sample('Current.Import', 'A', this.currentA),
      sample('Energy.Active.Import.Register', 'Wh', Math.round(this.meterWh)),
    ];
    const transaction = this.transactionId === null ? {} : { transactionId: this.transactionId };
    return this.call('MeterValues', { connectorId, ...transaction, meterValue: [{ timestamp: now(), sampledValue }] });
  }

  /** Runs after the answer to the current command has gone out. */
  private later(action: () => Promise<unknown>): void {
    setImmediate(() => {
      action().catch((error: Error) => console.warn(`fake wallbox: ${error.message}`));
    });
  }

  private sampleEvery(seconds: number): void {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      this.meterWh += (this.currentA * VOLTAGE * seconds) / 3600;
      this.later(() => this.sendMeterValues());
    }, seconds * 1000);
  }

  private setProfile(params: Params): void {
    if (this.ignoresProfiles) return;
    const { csChargingProfiles } = params as unknown as Profile;
    this.limitA = csChargingProfiles.chargingSchedule.chargingSchedulePeriod[0].limit;
    if (this.transactionId !== null) this.later(() => this.sendStatus(this.chargingStatus()));
  }

  private remoteStart(): void {
    this.later(() => (this.holdsStart ? this.sendStatus(this.chargingStatus()) : this.startTransaction()));
  }

  private async remoteStop(): Promise<void> {
    await this.stopTransaction();
    await this.sendStatus('Finishing');
  }

  /** A soft reset: the charge ends and the box comes back waiting for authorisation. */
  private async reboot(): Promise<void> {
    await this.stopTransaction();
    this.status = 'Preparing';
    this.limitA = null;
    await this.client?.close();
    await this.connect();
  }

  private commands(): Record<string, (params: Params) => void> {
    return {
      ChangeConfiguration: ({ key, value }) => {
        if (key === 'MeterValueSampleInterval') this.sampleEvery(Number(value));
      },
      TriggerMessage: ({ requestedMessage }) => {
        this.later(() => (requestedMessage === 'MeterValues' ? this.sendMeterValues() : this.sendStatus(this.status)));
      },
      SetChargingProfile: (params) => this.setProfile(params),
      RemoteStartTransaction: () => this.remoteStart(),
      RemoteStopTransaction: () => this.later(() => this.remoteStop()),
      Reset: () => this.later(() => this.reboot()),
    };
  }

  private refuses(method: string, params: Params): boolean {
    // It only knows its own transaction.
    if (method === 'RemoteStopTransaction' && params.transactionId !== this.transactionId) return true;
    return this.rejects.has(method);
  }

  private listen(client: InstanceType<typeof RPCClient>): void {
    for (const [method, run] of Object.entries(this.commands())) {
      client.handle(method, async (incoming) => {
        const params = incoming.params ?? {};
        this.received.push({ method, params });
        if (this.refuses(method, params)) return { status: 'Rejected' };
        run(params);
        return { status: 'Accepted' };
      });
    }
  }
}

if (import.meta.main) {
  const [url = 'ws://localhost:8887', stationId] = process.argv.slice(2);
  const wallbox = new FakeWallbox(url, stationId);
  await wallbox.connect(true);
  await wallbox.plugIn();
  console.log(`fake wallbox connected to ${url}, car plugged in`);
}
