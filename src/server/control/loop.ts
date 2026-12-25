import { TICK_S } from '../../shared/energy.ts';
import { METER_STALE_MS } from '../../shared/limits.ts';
import type { SurplusWindow } from '../../shared/surplus.ts';
import type {
  ChargerState, ChargerStatus, Decision, LiveState, MeterReading, Sample, Settings, Weather,
} from '../../shared/types.ts';
import type { Charger, ControlInput, Meters } from '../contracts.ts';
import { sunOn } from '../../shared/time.ts';
import { showsSurplus } from './decide.ts';
import { withEstimate } from './estimate.ts';

export const TICK_MS = TICK_S * 1000;
const COMMAND_TIMEOUT_MS = 10_000;

/** Charger states that mean a car is plugged in. */
const PLUGGED: readonly ChargerStatus[] = ['preparing', 'charging', 'suspendedEV', 'suspendedEVSE', 'finishing'];

export interface LoopDeps {
  meters: Pick<Meters, 'read'>;
  charger: Pick<Charger, 'state' | 'setCurrent'>;
  store: { settings(): Settings; saveSettings(settings: Settings): void; addSample(sample: Sample): void };
  weather: { current(): Weather | null };
  decide: (input: ControlInput) => Decision;
  learned: (settings: Settings, at: number) => SurplusWindow;
  houseW: (meter: MeterReading, carW: number) => number;
  now?: () => number;
  commandTimeoutMs?: number;
}

/** Reads, decides, commands the charger, records and publishes. Never two ticks at once. */
export class ControlLoop {
  #deps: LoopDeps;
  #now: () => number;
  #listeners = new Set<(state: LiveState) => void>();
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | null = null;
  #pending: { record: boolean } | null = null;
  #stopped = false;
  #offeredA: number;
  #changedAt = 0;
  #surplusAt = 0;
  #status: ChargerStatus = 'offline';   // as last seen by a tick
  #last: LiveState;

  constructor(deps: LoopDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#offeredA = deps.charger.state().offeredA;
    this.#last = {
      at: this.#now(),
      settings: deps.store.settings(),
      meter: null,
      houseW: 0,
      charger: deps.charger.state(),
      decision: { currentA: 0, surplusW: 0, reason: 'no-data' },
      weather: null,
    };
  }

  /** Ticks now and then every `intervalMs`. Only these ticks record samples. */
  start(intervalMs: number = TICK_MS): void {
    this.#timer = setInterval(() => void this.#request(true), intervalMs);
    void this.#request(true);
  }

  /** An extra tick, e.g. after a settings change; no sample, or energy would count twice. */
  tick(): Promise<void> {
    return this.#request(false);
  }

  state(): LiveState {
    return this.#last;
  }

  subscribe(listener: (state: LiveState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Stops ticking, waits for a tick in flight, then sets 0 A. */
  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#timer);
    await this.#running;
    await this.#command(0);
  }

  /** A request during a tick runs one more tick afterwards. */
  #request(record: boolean): Promise<void> {
    if (this.#stopped) return this.#running ?? Promise.resolve();
    this.#pending = { record: record || this.#pending?.record === true };
    this.#running ??= this.#drain();
    return this.#running;
  }

  async #drain(): Promise<void> {
    await null; // so `#running` is assigned before the `finally` below clears it
    try {
      while (this.#pending && !this.#stopped) {
        const { record } = this.#pending;
        this.#pending = null;
        await this.#once(record).catch((error: unknown) => console.error('control tick failed', error));
      }
    } finally {
      this.#running = null;
    }
  }

  async #once(record: boolean): Promise<void> {
    const at = this.#now();
    const before = this.#deps.charger.state();
    this.#leaveFastOnUnplug(before.status);
    const settings = this.#deps.store.settings();
    const meter = this.#deps.meters.read();
    const weather = this.#deps.weather.current();
    const offer = { offeredA: before.offeredA, voltageV: settings.voltageV, meter, now: at };
    const measured = withEstimate(before, offer);
    const decision = this.#deps.decide({
      now: at,
      settings,
      meter,
      chargerPowerW: measured.powerW,
      chargerPowerAt: measured.powerAt,
      previousA: before.offeredA,
      previousReason: this.#last.decision.reason,
      changedAt: this.#changedAt,
      sun: sunOn(weather, at),
      learned: this.#deps.learned(settings, at),
      surplusAt: this.#surplusAt,
    });
    this.#noteSurplus(at, meter, measured.powerW, settings);
    await this.#command(decision.currentA);
    const after = this.#deps.charger.state();
    this.#noteOffered(after.offeredA, at);
    const charger = withEstimate(after, offer);   // the car still draws what was offered before the command
    const houseW = meter ? this.#deps.houseW(meter, measured.powerW) : 0;
    if (record && meter && at - meter.at <= METER_STALE_MS) this.#record(at, meter, houseW, measured, charger);
    this.#publish({ at, settings, meter, houseW, charger, decision, weather });
  }

  /** Fast mode is for the car that asked for it: unplugging goes back to solar. */
  #leaveFastOnUnplug(status: ChargerStatus): void {
    const unplugged = status === 'available' && PLUGGED.includes(this.#status);
    this.#status = status;
    if (!unplugged) return;
    const { store } = this.#deps;
    const settings = store.settings();
    if (settings.mode === 'fast') store.saveSettings({ ...settings, mode: 'solar' });
  }

  #noteSurplus(at: number, meter: MeterReading | null, carW: number, settings: Settings): void {
    if (meter && at - meter.at <= METER_STALE_MS && showsSurplus(meter, carW, settings)) this.#surplusAt = at;
  }

  #noteOffered(amps: number, at: number): void {
    if (amps === this.#offeredA) return;
    this.#offeredA = amps;
    this.#changedAt = at;
  }

  /** Gives up after a timeout: a command that never settles must not end control. */
  async #command(amps: number): Promise<void> {
    const limit = this.#deps.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${limit} ms`)), limit);
    });
    try {
      await Promise.race([this.#deps.charger.setCurrent(amps), timeout]);
    } catch (error) {
      console.error(`could not set the charger to ${amps} A`, error);
    } finally {
      clearTimeout(timer);
    }
  }

  /** `measured` is the charger before the command, `commanded` after it. */
  #record(at: number, meter: MeterReading, houseW: number, measured: ChargerState, commanded: ChargerState): void {
    const { pvW, gridW, batteryW, batterySoc } = meter;
    this.#deps.store.addSample({
      at, pvW, houseW, gridW, batteryW, batterySoc, carW: measured.powerW, offeredA: commanded.offeredA,
    });
  }

  #publish(state: LiveState): void {
    this.#last = state;
    for (const listener of this.#listeners) listener(state);
  }
}
