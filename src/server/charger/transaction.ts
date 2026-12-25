import type { ChargerStatus } from '../../shared/types.ts';
import type { SessionLog } from '../contracts.ts';

/** A connector in one of these states has no transaction. */
export const isIdle = (status: ChargerStatus): boolean => status === 'available' || status === 'preparing';

/** `since` is its start, or when we first heard of one that was already open. */
interface Open { id: number; since: number; startWh: number | null }

/** The one transaction of the one connector, mirrored into the session log. */
export class Transactions {
  private open: Open | null = null;
  private stoppedId: number | null = null;
  private meterWh: number | null = null;
  private readonly log: SessionLog;

  constructor(log: SessionLog) {
    this.log = log;
  }

  get openId(): number | null {
    return this.open?.id ?? null;
  }

  get sessionWh(): number {
    const startWh = this.open?.startWh;
    if (startWh == null || this.meterWh === null) return 0;
    return Math.max(0, this.meterWh - startWh);
  }

  start(at: number, meterWh: number): number {
    // The charger repeats StartTransaction when our answer got lost.
    if (this.open?.since === at && this.open.startWh === meterWh) return this.open.id;
    if (this.open) this.log.stop(this.open.id, at, meterWh);
    const id = this.log.start(at, meterWh);
    this.open = { id, since: at, startWh: meterWh };
    this.meterWh = meterWh;
    return id;
  }

  /** A transaction that is over by the time we hear of it: logged, never open. */
  past(at: number, meterWh: number): number {
    return this.log.start(at, meterWh);
  }

  /** An id that is not the open one (an old or unknown one) leaves the open one alone. */
  stop(id: number, at: number, meterWh: number): void {
    const ofOpen = this.open?.id === id;
    // Ids repeat: one dated before the open transaction began is a replayed namesake's.
    if (ofOpen && at < this.open!.since) return;
    this.log.stop(id, at, meterWh);
    this.stoppedId = id;
    if (!ofOpen) return;
    this.meterWh = meterWh;
    this.open = null;
  }

  /** A transaction opened before this process started: its real start is unknown to us. */
  adopt(id: number): void {
    if (this.open || id === this.stoppedId) return;
    this.open = { id, since: Date.now(), startWh: null };
  }

  reading(meterWh: number): void {
    this.meterWh = meterWh;
    // ponytail: an adopted session counts from the first reading seen; ask the log for the start if it matters.
    if (this.open) this.open.startWh ??= meterWh;
  }

  /** An idle connector with a transaction means its StopTransaction is lost, or still queued. */
  follow(status: ChargerStatus): void {
    if (!isIdle(status)) return;
    if (this.open && this.meterWh !== null) {
      this.log.stop(this.open.id, Date.now(), this.meterWh);
    }
    this.open = null;
  }
}
