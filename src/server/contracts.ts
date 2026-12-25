import type { Metric, SourceConfig } from '../shared/source.ts';
import type { SurplusWindow } from '../shared/surplus.ts';
import type { ChargerState, DecisionReason, MeterReading, Settings, SunTimes } from '../shared/types.ts';

export interface Charger {
  state(): ChargerState;
  setCurrent(amps: number): Promise<void>;   // 0 = pause
  close(): Promise<void>;
}

export interface SessionLog {
  start(at: number, meterWh: number): number;               // returns transaction id
  stop(transactionId: number, at: number, meterWh: number): void;
}

export interface OcppOptions { port: number; stationId?: string; idTag: string; sessions: SessionLog; }

export interface Meters { read(): MeterReading | null; close(): Promise<void>; }

export interface StoredSource extends SourceConfig { password: string; }

/** The values received so far, each with its own time. */
export type Known = Partial<Record<Metric, { value: number; at: number }>>;

/** One open connection to a data source. */
export interface Feed {
  known(): Known;
  failure(): string | null;   // why there is nothing to read, when known
  settled(): boolean;         // a test has nothing more to wait for
  close(): Promise<void>;
}

export interface ControlInput {
  now: number;
  settings: Settings;
  meter: MeterReading | null;
  chargerPowerW: number;
  previousA: number;          // current offered on the last tick
  previousReason: DecisionReason; // reason of the last tick
  changedAt: number;          // epoch ms the offered current last changed, 0 = never
  chargerPowerAt: number;     // epoch ms of chargerPowerW
  sun: SunTimes | null;       // today
  learned: SurplusWindow;     // when Smart mode may charge on its own
  surplusAt: number;          // epoch ms the surplus last reached the minimum, 0 = never
}
