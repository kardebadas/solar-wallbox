import type { Settings } from './types.ts';

/** A meter reading older than this is not live data: not to be acted on, nor recorded. */
export const METER_STALE_MS = 90_000;

export type NumericSetting = Exclude<keyof Settings, 'mode' | 'forecastProvider' | 'forecastContact'>;

interface Range { minimum: number; maximum: number; integer?: boolean; }

const current: Range = { minimum: 6, maximum: 32, integer: true };

/** Accepted values of every numeric setting; the server validates and the web forms offer these. */
export const SETTING_RANGES: Record<NumericSetting, Range> = {
  minCurrentA: current,
  maxCurrentA: current,
  voltageV: { minimum: 200, maximum: 260 },
  batteryFloorSoc: { minimum: 0, maximum: 95 },
  importLimitW: { minimum: 0, maximum: 50_000 },
  pvPeakKw: { minimum: 0, maximum: 100 },
  panelTiltDeg: { minimum: 0, maximum: 90 },
  panelAzimuthDeg: { minimum: -180, maximum: 180 },
  systemEfficiencyPct: { minimum: 30, maximum: 100 },
  inverterMaxKw: { minimum: 0, maximum: 100 },
  batteryKwh: { minimum: 0, maximum: 500 },
  gridWindowStartMin: { minimum: 0, maximum: 1439, integer: true },
  gridWindowEndMin: { minimum: 0, maximum: 1439, integer: true },
  gridWindowA: current,
  surplusLookbackDays: { minimum: 1, maximum: 14, integer: true },
  latitude: { minimum: -90, maximum: 90 },
  longitude: { minimum: -180, maximum: 180 },
};
