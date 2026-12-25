import { FORECAST_PROVIDERS } from '../../shared/forecast.ts';
import { SETTING_RANGES } from '../../shared/limits.ts';
import type { Settings } from '../../shared/types.ts';

export const DEFAULT_SETTINGS: Settings = {
  mode: 'solar',
  minCurrentA: 6,
  maxCurrentA: 31,
  voltageV: 230,
  batteryFloorSoc: 0,
  importLimitW: 10_350,
  pvPeakKw: 0,
  panelTiltDeg: 30,
  panelAzimuthDeg: 0,
  systemEfficiencyPct: 80,
  inverterMaxKw: 0,
  batteryKwh: 0,
  gridWindowStartMin: 0,
  gridWindowEndMin: 0,
  gridWindowA: 6,
  surplusLookbackDays: 7,
  latitude: 0,
  longitude: 0,
  forecastProvider: 'open-meteo',
  forecastContact: '',
};

const numbers = Object.fromEntries(
  Object.entries(SETTING_RANGES).map(([name, { minimum, maximum, integer }]) =>
    [name, { type: integer ? 'integer' : 'number', minimum, maximum }]),
);

/** JSON schema of a `Partial<Settings>`, built from the shared ranges. */
export const settingsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    mode: { type: 'string', enum: ['off', 'solar', 'fast'] },
    forecastProvider: { type: 'string', enum: FORECAST_PROVIDERS },
    forecastContact: { type: 'string', maxLength: 200, pattern: '^[ -~]*$' },   // it goes into an HTTP header
    ...numbers,
  },
} as const;

/** An error fastify answers with 400 (or another client status) and this message. */
export function requestError(message: string, statusCode = 400): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

/** Applies a schema-validated patch and checks the rules that span two fields. */
export function mergeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const merged = { ...base, ...patch };
  if (merged.minCurrentA > merged.maxCurrentA) {
    throw requestError('minCurrentA must not be greater than maxCurrentA');
  }
  if (merged.forecastProvider === 'met-norway' && !merged.forecastContact.trim()) {
    throw requestError('MET Norway needs a contact: your email address or website');
  }
  return merged;
}
