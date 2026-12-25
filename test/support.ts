import type { ChargerState, Sample, Settings } from '../src/shared/types.ts';
import { Store } from '../src/server/store/db.ts';
import { startSystem, type SystemSeed } from '../src/server/system.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';

export const local = (month: number, day: number, hour = 0, minute = 0, second = 0): number =>
  new Date(2026, month - 1, day, hour, minute, second).getTime();

export const NOW = local(6, 15, 12);

export const memoryStore = (settings: Partial<Settings> = {}): Store =>
  new Store(':memory:', { ...DEFAULT_SETTINGS, ...settings }, NOW);

export const sample = (at: number, values: Partial<Sample> = {}): Sample => ({
  at, pvW: 0, houseW: 0, gridW: 0, batteryW: 0, batterySoc: 50, carW: 0, offeredA: 0, ...values,
});

/** Keeps the process time zone, which these local times depend on. */
export const systemSeed = (values: Partial<SystemSeed> = {}): SystemSeed => ({
  timezone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
  stationId: '', idTag: 'solar-wallbox', allowedHosts: [], password: '', ...values,
});

export const memorySystem = (store: Store, values: Partial<SystemSeed> = {}) => startSystem(store, systemSeed(values));

/** A weather service that knows nothing. */
export const noWeather = {
  current: () => null,
  tiltedWm2: () => new Map<number, number>(),
  pvW: () => new Map<number, number>(),
  status: () => ({ provider: 'open-meteo' as const, fetchedAt: null, error: null }),
  refresh: async () => {},
};

/** A charger that remembers every current it was given. */
export function fakeCharger(powerW = 0) {
  const commands: number[] = [];
  const state: ChargerState = { status: 'charging', powerW, currentA: 0, offeredA: 0, sessionWh: 0, powerAt: NOW - 5000 };
  return {
    commands,
    state: () => ({ ...state }),
    setCurrent: async (amps: number) => {
      commands.push(amps);
      state.offeredA = amps;
    },
  };
}
