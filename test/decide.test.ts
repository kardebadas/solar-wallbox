import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ControlInput } from '../src/server/contracts.ts';
import { SETTLE_MS, decide, houseW } from '../src/server/control/decide.ts';
import { METER_STALE_MS } from '../src/shared/limits.ts';
import { WHOLE_DAY } from '../src/shared/surplus.ts';
import type { MeterReading, Settings } from '../src/shared/types.ts';

const NOW = 1_000_000_000;
const SUN = { sunrise: NOW - 3_600_000, sunset: NOW + 3_600_000 };
const SETTINGS: Settings = {
  mode: 'solar', minCurrentA: 6, maxCurrentA: 31, voltageV: 230,
  batteryFloorSoc: 0, importLimitW: 10_350, latitude: 0, longitude: 0,
  pvPeakKw: 0, panelTiltDeg: 30, panelAzimuthDeg: 0, systemEfficiencyPct: 80, inverterMaxKw: 0, batteryKwh: 0,
  gridWindowStartMin: 0, gridWindowEndMin: 0, gridWindowA: 6, surplusLookbackDays: 7,
  forecastProvider: 'open-meteo', forecastContact: '',
};
const METER: MeterReading = { pvW: 3000, gridW: 0, batteryW: 0, batterySoc: 50, at: NOW };

interface Case { settings?: Partial<Settings>; meter?: Partial<MeterReading> | null; input?: Partial<ControlInput>; }

function run({ settings, meter, input }: Case = {}) {
  return decide({
    now: NOW,
    settings: { ...SETTINGS, ...settings },
    meter: meter === null ? null : { ...METER, ...meter },
    chargerPowerW: 0,
    previousA: 6,
    previousReason: 'minimum',
    changedAt: 0,
    chargerPowerAt: NOW,
    sun: SUN,
    learned: WHOLE_DAY,
    surplusAt: 0,
    ...input,
  });
}

function expect(scenario: Case, currentA: number, reason: string) {
  const decision = run(scenario);
  assert.deepEqual([decision.currentA, decision.reason], [currentA, reason], JSON.stringify(scenario));
}

test('houseW subtracts the car and never goes negative', () => {
  assert.equal(houseW({ ...METER, pvW: 3000, batteryW: -500, gridW: 100 }, 1380), 1220);
  assert.equal(houseW({ ...METER, pvW: 0 }, 1380), 0);
});

test('off never charges, whatever the inputs', () => {
  const off = { mode: 'off' as const };
  expect({ settings: off, meter: { batteryW: -5000, batterySoc: 100 }, input: { previousA: 31 } }, 0, 'off');
  expect({ settings: off, meter: null }, 0, 'off');
  expect({ settings: off, meter: null, input: { sun: null, chargerPowerW: 7000 } }, 0, 'off');
});

test('fast uses the maximum, day or night', () => {
  const fast = { mode: 'fast' as const };
  expect({ settings: fast }, 31, 'fast');
  expect({ settings: fast, meter: { at: SUN.sunset + 1 }, input: { now: SUN.sunset + 1 } }, 31, 'fast');
});

test('fast without a fresh meter stays at the minimum: the grid limit cannot be checked', () => {
  const fast = { mode: 'fast' as const };
  expect({ settings: fast, meter: null }, 6, 'no-data');
  expect({ settings: fast, meter: { at: NOW - METER_STALE_MS - 1 } }, 6, 'no-data');
  expect({ settings: fast, meter: null, input: { sun: null, now: SUN.sunset + 1 } }, 6, 'no-data');
});

test('night: before sunrise and from sunset on', () => {
  expect({ input: { now: SUN.sunrise - 1 } }, 0, 'night');
  expect({ input: { now: SUN.sunrise }, meter: { at: SUN.sunrise } }, 6, 'minimum');
  expect({ input: { now: SUN.sunset - 1 }, meter: { at: SUN.sunset - 1 } }, 6, 'minimum');
  expect({ input: { now: SUN.sunset } }, 0, 'night');
});

test('without sun times, daylight means PV above 50 W', () => {
  const input = { sun: null };
  expect({ input, meter: { pvW: 50 } }, 0, 'night');
  expect({ input, meter: { pvW: 51 } }, 6, 'minimum');
  expect({ input, meter: null }, 0, 'no-data');
  expect({ input, meter: { at: NOW - METER_STALE_MS - 1 } }, 0, 'no-data');
});

test('stale or missing data never exceeds the minimum', () => {
  const rich = { batteryW: -6000, batterySoc: 100 };
  const input = { previousA: 20, chargerPowerW: 4600 };
  expect({ meter: null, input }, 6, 'no-data');
  expect({ meter: { ...rich, at: NOW - METER_STALE_MS - 1 }, input }, 6, 'no-data');
  expect({ meter: { ...rich, at: NOW - METER_STALE_MS }, input }, 31, 'surplus');
  assert.equal(run({ meter: null }).surplusW, 0);
});

test('battery floor stops below it and resumes only 3 points above', () => {
  const settings = { batteryFloorSoc: 40 };
  expect({ settings, meter: { batterySoc: 39.9 } }, 0, 'battery-low');
  expect({ settings, meter: { batterySoc: 40 } }, 6, 'minimum');
  const stopped = { previousA: 0, previousReason: 'battery-low' as const };
  expect({ settings, meter: { batterySoc: 42.9 }, input: stopped }, 0, 'battery-low');
  expect({ settings, meter: { batterySoc: 43 }, input: stopped }, 6, 'minimum');
  expect({ settings: { batteryFloorSoc: 0 }, meter: { batterySoc: 0 }, input: stopped }, 6, 'minimum');
  expect({ settings: { batteryFloorSoc: 99 }, meter: { batterySoc: 100 }, input: stopped }, 6, 'minimum');
});

test('surplus counts car power and battery charging, minus discharge and import', () => {
  const decision = run({ meter: { batteryW: -2000, gridW: 100 }, input: { chargerPowerW: 1380 } });
  assert.deepEqual(decision, { currentA: 14, surplusW: 3280, reason: 'surplus' });
});

test('daylight minimum is unconditional and whole amps are clamped', () => {
  expect({ meter: { pvW: 0, gridW: 3000, batteryW: 4000 } }, 6, 'minimum');
  expect({ meter: { batteryW: -1379 } }, 6, 'minimum');
  expect({ meter: { batteryW: -1380 } }, 6, 'surplus');
  expect({ meter: { batteryW: -1609 } }, 6, 'surplus');
  expect({ meter: { batteryW: -1610 } }, 7, 'surplus');
  expect({ meter: { batteryW: -20_000 } }, 31, 'surplus');
});

test('without a state of charge the minimum battery level is ignored', () => {
  const settings = { batteryFloorSoc: 40 };
  const meter = { batterySoc: 0, noSoc: true };
  expect({ settings, meter }, 6, 'minimum');
  expect({ settings, meter, input: { previousA: 0, previousReason: 'battery-low' } }, 6, 'minimum');
});

const FULL = { batterySoc: 98, gridW: 0, batteryW: 0 };
const PROBING = { previousA: 10, chargerPowerW: 2300 };

test('probe asks one amp more when the battery is full and nothing pays for the car', () => {
  expect({ meter: FULL, input: PROBING }, 11, 'probing');
  expect({ meter: { ...FULL, gridW: 100 }, input: PROBING }, 11, 'probing');
  expect({ meter: { ...FULL, batteryW: 100 }, input: PROBING }, 11, 'probing');
});

test('probe backs down when the battery or grid starts paying', () => {
  expect({ meter: { ...FULL, batteryW: 101 }, input: PROBING }, 9, 'surplus');
  expect({ meter: { ...FULL, gridW: 101 }, input: PROBING }, 9, 'surplus');
  expect({ meter: { ...FULL, batterySoc: 97.9 }, input: PROBING }, 10, 'surplus');
});

test('probe needs a running charge and stays close to what the car draws', () => {
  expect({ meter: FULL, input: { previousA: 0, chargerPowerW: 0 } }, 6, 'minimum');
  expect({ meter: FULL, input: { previousA: 6, chargerPowerW: 0 } }, 6, 'minimum');
  expect({ meter: FULL, input: { previousA: 20, chargerPowerW: 2300 } }, 12, 'probing');
  expect({ meter: FULL, input: { previousA: 31, chargerPowerW: 7130 } }, 31, 'surplus');
});

test('grid limit reduces the current or stops it, in every charging mode', () => {
  const fast = { mode: 'fast' as const, importLimitW: 4600 };
  expect({ settings: fast, meter: { gridW: 2300 } }, 10, 'grid-limit');
  expect({ settings: fast, meter: { gridW: 3220 } }, 6, 'grid-limit');
  expect({ settings: fast, meter: { gridW: 3221 } }, 0, 'grid-limit');
  expect({ settings: fast, meter: { gridW: 20_000 } }, 0, 'grid-limit');
  expect({ settings: fast, meter: { gridW: 4600 }, input: { chargerPowerW: 2300 } }, 10, 'grid-limit');
  expect({ settings: { importLimitW: 1000 }, meter: { gridW: 0 } }, 0, 'grid-limit');
});

test('grid limit is skipped without a fresh meter', () => {
  const settings = { mode: 'fast' as const, importLimitW: 100 };
  expect({ settings, meter: null }, 6, 'no-data');
  expect({ settings, meter: { gridW: 9000, at: NOW - METER_STALE_MS - 1 } }, 6, 'no-data');
});

test('current is always 0 or a whole number between minimum and maximum', () => {
  for (let watts = -9000; watts <= 9000; watts += 137) {
    const { currentA } = run({ meter: { batteryW: watts, batterySoc: 99 }, input: PROBING });
    assert.ok(Number.isInteger(currentA) && currentA >= 6 && currentA <= 31, `${watts} W gave ${currentA} A`);
  }
});

test('the floor + 3 margin applies only after a battery-low stop', () => {
  const settings = { batteryFloorSoc: 40 };
  const meter = { batterySoc: 41 };
  for (const previousReason of ['night', 'off', 'grid-limit'] as const) {
    expect({ settings, meter, input: { previousA: 0, previousReason } }, 6, 'minimum');
  }
  expect({ settings, meter, input: { previousA: 0, previousReason: 'battery-low' } }, 0, 'battery-low');
});

test('a data gap does not override the battery floor', () => {
  const settings = { batteryFloorSoc: 40 };
  const input = { previousA: 0, previousReason: 'battery-low' as const };
  const stale = { at: NOW - METER_STALE_MS - 1 };
  expect({ settings, meter: null, input }, 0, 'battery-low');
  expect({ settings, meter: stale, input }, 0, 'battery-low');
  expect({ settings, meter: null, input: { ...input, sun: null } }, 0, 'battery-low');
  expect({ settings, meter: null, input: { ...input, now: SUN.sunset } }, 0, 'night');
  expect({ meter: null, input }, 6, 'no-data');
});

const CHANGED = NOW - 20_000;
const UNSETTLED = CHANGED + SETTLE_MS - 1;
const RICH = { batteryW: -6000 };
const JUST_CHANGED = { previousA: 10, previousReason: 'surplus' as const, changedAt: CHANGED, chargerPowerW: 2300 };

test('readings older than the last change hold the current', () => {
  expect({ meter: { ...RICH, at: UNSETTLED }, input: JUST_CHANGED }, 10, 'surplus');
  expect({ meter: RICH, input: { ...JUST_CHANGED, chargerPowerAt: UNSETTLED } }, 10, 'surplus');
  const settled = CHANGED + SETTLE_MS;
  expect({ meter: { ...RICH, at: settled }, input: { ...JUST_CHANGED, chargerPowerAt: settled } }, 31, 'surplus');
  const fast = { mode: 'fast' as const, importLimitW: 4600 };
  expect({ settings: fast, meter: { at: UNSETTLED, gridW: 9000 }, input: JUST_CHANGED }, 10, 'surplus');
  expect({ settings: { maxCurrentA: 8 }, meter: { at: UNSETTLED }, input: JUST_CHANGED }, 8, 'surplus');
});

test('a frozen meter reading never lets the current climb', () => {
  const meter = { ...RICH, at: CHANGED };
  for (let age = 0; age <= 150_000; age += 30_000) {
    const now = CHANGED + age;
    const { currentA } = run({ meter, input: { ...JUST_CHANGED, now, chargerPowerAt: now } });
    assert.ok(currentA <= 10, `${currentA} A after ${age} ms`);
  }
});

test('holding never delays off, night or the battery floor, nor fast without a meter', () => {
  const meter = { at: UNSETTLED };
  expect({ settings: { mode: 'off' }, meter, input: JUST_CHANGED }, 0, 'off');
  expect({ meter, input: { ...JUST_CHANGED, now: SUN.sunset } }, 0, 'night');
  expect({ settings: { batteryFloorSoc: 60 }, meter, input: JUST_CHANGED }, 0, 'battery-low');
  expect({ settings: { mode: 'fast' }, meter: null, input: JUST_CHANGED }, 6, 'no-data');
});

test('a charger that stops reporting power falls back to the minimum, not for ever held', () => {
  const changedAt = NOW - METER_STALE_MS;
  const silent = { ...JUST_CHANGED, changedAt, chargerPowerAt: changedAt };
  expect({ meter: RICH, input: { ...silent, now: NOW - 1 } }, 10, 'surplus');
  expect({ meter: RICH, input: silent }, 6, 'no-data');
  expect({ meter: RICH, input: { ...silent, previousA: 0 } }, 0, 'no-data');
});

test('paused and drawing nothing restarts even if the charger stays silent', () => {
  const paused = { previousA: 0, previousReason: 'night' as const, changedAt: CHANGED, chargerPowerAt: 0 };
  expect({ input: paused }, 6, 'minimum');
  expect({ meter: { at: UNSETTLED }, input: paused }, 0, 'night');
});
