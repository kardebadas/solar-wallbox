/** The grid charging window of Smart mode. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ControlInput } from '../src/server/contracts.ts';
import { decide } from '../src/server/control/decide.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import { WHOLE_DAY } from '../src/shared/surplus.ts';
import type { MeterReading, Settings } from '../src/shared/types.ts';
import { local } from './support.ts';

const WINDOW: Partial<Settings> = { gridWindowStartMin: 600, gridWindowEndMin: 1080, gridWindowA: 10 };
const NIGHT: Partial<Settings> = { gridWindowStartMin: 1380, gridWindowEndMin: 420, gridWindowA: 10 };

interface Case {
  at: number;
  settings?: Partial<Settings>;
  meter?: Partial<MeterReading> | null;
  input?: Partial<ControlInput>;
}

/** No sun, nothing from the battery or grid; the sun is up from 7 to 19. */
function expect({ at, settings = WINDOW, meter, input }: Case, currentA: number, reason: string) {
  const sun = { sunrise: new Date(at).setHours(7, 0), sunset: new Date(at).setHours(19, 0) };
  const decision = decide({
    now: at,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    meter: meter === null ? null : { pvW: 0, gridW: 0, batteryW: 0, batterySoc: 50, at, ...meter },
    chargerPowerW: 0, previousA: 0, previousReason: 'night', changedAt: 0, chargerPowerAt: at, sun, learned: WHOLE_DAY, surplusAt: 0,
    ...input,
  });
  assert.deepEqual([decision.currentA, decision.reason], [currentA, reason], new Date(at).toString());
}

test('the window starts at its start and ends just before its end', () => {
  expect({ at: local(6, 15, 9, 59) }, 6, 'minimum');
  expect({ at: local(6, 15, 10) }, 10, 'grid-window');
  expect({ at: local(6, 15, 17, 59) }, 10, 'grid-window');
  expect({ at: local(6, 15, 18) }, 6, 'minimum');
});

test('no window when start and end are the same', () => {
  const none = { gridWindowStartMin: 600, gridWindowEndMin: 600, gridWindowA: 16 };
  expect({ at: local(6, 15, 10), settings: none }, 6, 'minimum');
  expect({ at: local(6, 15, 2), settings: none }, 0, 'night');
});

test('a window can wrap past midnight and charges at night', () => {
  for (const at of [local(6, 15, 23), local(6, 15, 0), local(6, 15, 6, 59)]) {
    expect({ at, settings: NIGHT }, 10, 'grid-window');
  }
  expect({ at: local(6, 15, 22, 59), settings: NIGHT }, 0, 'night');
  expect({ at: local(6, 15, 7), settings: NIGHT }, 6, 'minimum');
});

test('more sun than the window current gives more', () => {
  const at = local(6, 15, 12);
  expect({ at, meter: { batteryW: -4600 } }, 20, 'surplus');
  expect({ at, meter: { batteryW: -2300 } }, 10, 'surplus');
  expect({ at, meter: { batteryW: -2000 } }, 10, 'grid-window');
});

test('the window current is clamped to the configured currents', () => {
  const at = local(6, 15, 12);
  expect({ at, settings: { ...WINDOW, maxCurrentA: 8 } }, 8, 'grid-window');
  expect({ at, settings: { ...WINDOW, minCurrentA: 12 } }, 12, 'grid-window');
});

test('off, the battery floor and the import limit override the window', () => {
  const at = local(6, 15, 2);
  expect({ at, settings: { ...NIGHT, mode: 'off' } }, 0, 'off');
  expect({ at, settings: { ...NIGHT, batteryFloorSoc: 60 } }, 0, 'battery-low');
  expect({ at, settings: { ...NIGHT, batteryFloorSoc: 60 }, meter: null, input: { previousReason: 'battery-low' } }, 0, 'battery-low');
  expect({ at, settings: { ...NIGHT, importLimitW: 2000 } }, 8, 'grid-limit');
  expect({ at, settings: { ...NIGHT, importLimitW: 1000 } }, 0, 'grid-limit');
});

test('a stale or missing meter never gives more than the minimum', () => {
  const at = local(6, 15, 2);
  expect({ at, settings: NIGHT, meter: null }, 6, 'no-data');
  expect({ at, settings: NIGHT, meter: { at: at - 600_000 } }, 6, 'no-data');
  expect({ at, settings: NIGHT, meter: null, input: { sun: null } }, 6, 'no-data');
  expect({ at: local(6, 15, 9), settings: NIGHT, meter: null, input: { sun: null } }, 0, 'no-data');
});

test('at the window end at night the car stops, settled or not', () => {
  const at = local(6, 16, 7);
  const settings = { ...NIGHT, gridWindowEndMin: 300 };
  const input = { previousA: 10, previousReason: 'grid-window' as const, changedAt: at - 1000 };
  expect({ at: local(6, 16, 5), settings, input }, 0, 'night');
});

test('the window follows the local clock across a change to summer time', (t) => {
  const before = process.env.TZ;
  process.env.TZ = 'Europe/London';
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
  const settings = { gridWindowStartMin: 180, gridWindowEndMin: 240, gridWindowA: 10 };
  // 29 March 2026: the clock jumps from 01:00 to 02:00.
  expect({ at: Date.UTC(2026, 2, 29, 1, 59), settings }, 0, 'night');
  expect({ at: Date.UTC(2026, 2, 29, 2, 0), settings }, 10, 'grid-window');
  expect({ at: Date.UTC(2026, 2, 29, 3, 0), settings }, 0, 'night');
});
