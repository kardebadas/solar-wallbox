const GRACE_MS = 10_000;   // for the car to ramp down and the meters to follow
const IDLE_A = 1;
const IDLE_W = 230;
const PROOF = 2;           // one sample can be lagging
const STUCK_MS = 55_000;   // about a minute: the second tick after the first
const STOP_WAIT_MS = 28_000;   // one tick, less its jitter

/** Judges whether an accepted 0 A limit is being obeyed. */
export class PauseWatch {
  private since: number | null = null;
  private drawing = 0;
  private chargingSince: number | null = null;
  private stopAt: number | null = null;   // last RemoteStopTransaction during this charge

  get ignored(): boolean {
    return this.drawing >= PROOF;
  }

  accepted(): void {
    this.since ??= Date.now();
  }

  reset(): void {
    this.since = null;
    this.drawing = 0;
    this.chargingSince = null;
    this.stopAt = null;
  }

  get stopTried(): boolean {
    return this.stopAt !== null;
  }

  /** A stop needs time to take effect before anything stronger. */
  get stopPending(): boolean {
    return this.stopAt !== null && Date.now() - this.stopAt < STOP_WAIT_MS;
  }

  stopSent(): void {
    this.stopAt = Date.now();
  }

  /** On every turn at 0 A: true once the charger has said `charging` for too long, samples or not. */
  stuck(charging: boolean): boolean {
    if (!charging) {
      this.chargingSince = null;
      this.stopAt = null;
      return false;
    }
    this.chargingSince ??= Date.now();
    return Date.now() - this.chargingSince >= STUCK_MS;
  }

  sample({ currentA, powerW }: { currentA?: number; powerW?: number }): void {
    if (currentA === undefined && powerW === undefined) return;
    if (this.since === null || Date.now() - this.since < GRACE_MS) return;
    this.drawing = (currentA ?? 0) > IDLE_A || (powerW ?? 0) > IDLE_W ? this.drawing + 1 : 0;
  }
}
