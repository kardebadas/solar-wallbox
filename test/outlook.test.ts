import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOutlook, type OutlookInput } from '../src/server/outlook.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import type { MeterReading, Settings } from '../src/shared/types.ts';
import { local, sample } from './support.ts';

const HOUR = 3_600_000;
const HOME: Settings = { ...DEFAULT_SETTINGS, pvPeakKw: 6, batteryKwh: 10, batteryFloorSoc: 20 };

/** The same radiation on the panels in every hour of the three days from `now`. */
function radiation(now: number, wm2: number): Map<number, number> {
  const start = new Date(now).setHours(0, 0, 0, 0);
  return new Map(Array.from({ length: 74 }, (_, i) => [start + i * HOUR, wm2]));
}

const meter = (at: number, values: Partial<MeterReading> = {}): MeterReading => ({
  pvW: 0, gridW: 0, batteryW: 1000, batterySoc: 50, at, ...values,
});

function outlook(now: number, input: Partial<OutlookInput> = {}) {
  return buildOutlook({ now, settings: HOME, meter: meter(now), samples: [], tiltedWm2: new Map(), ...input });
}

const close = (actual: number | null, expected: number) =>
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

test('nothing configured and nothing known: 48 empty hours', () => {
  const now = local(6, 15, 12);
  const result = outlook(now, { settings: DEFAULT_SETTINGS, meter: null, tiltedWm2: radiation(now, 500) });
  assert.equal(result.hours.length, 48);
  assert.deepEqual(result.hours[13], {
    at: local(6, 15, 13), forecastPvW: null, actualPvW: null, houseW: null, soc: null, projected: true,
  });
  assert.deepEqual(
    [result.todayForecastKwh, result.todayActualKwh, result.tomorrowForecastKwh], [null, 0, null]);
  assert.deepEqual([result.consumptionNowW, result.consumptionAvg15W, result.battery], [null, null, null]);
});

test('the forecast is peak power times radiation and efficiency, capped by the inverter', () => {
  const now = local(6, 15, 12);
  const tiltedWm2 = radiation(now, 500);
  assert.equal(outlook(now, { tiltedWm2 }).hours[0].forecastPvW, 2400);
  close(outlook(now, { tiltedWm2 }).todayForecastKwh, 24 * 2.4);
  const capped = outlook(now, { tiltedWm2, settings: { ...HOME, inverterMaxKw: 2 } });
  assert.equal(capped.hours[0].forecastPvW, 2000);
  close(capped.tomorrowForecastKwh, 48);
});

test('a provider that gives panel power is used as it is, up to the inverter', () => {
  const now = local(6, 15, 12);
  const pvW = radiation(now, 3000);
  assert.equal(outlook(now, { pvW }).hours[0].forecastPvW, 3000);
  assert.equal(outlook(now, { pvW, settings: { ...HOME, inverterMaxKw: 2 } }).hours[0].forecastPvW, 2000);
});

test('no total for today when the forecast starts after the early hours', () => {
  const now = local(6, 15, 12);
  const late = new Map([...radiation(now, 500)].filter(([at]) => at >= local(6, 15, 9)));
  const result = outlook(now, { tiltedWm2: late });
  assert.equal(result.todayForecastKwh, null);
  close(result.tomorrowForecastKwh, 24 * 2.4);
});

test('without weather the battery is known but not projected', () => {
  const now = local(6, 15, 12);
  const { battery, hours } = outlook(now);
  assert.deepEqual(battery, {
    soc: 50, capacityKwh: 10, usableKwh: 3, hoursLeftNow: 3, hoursLeftAvg15: null, hoursToFull: null, minimumAt: null,
  });
  assert.equal(hours[20].soc, null);
});

test('no meter, or a stale one: no battery and no consumption now', () => {
  const now = local(6, 15, 12);
  for (const reading of [null, meter(now - 600_000)]) {
    const result = outlook(now, { meter: reading });
    assert.deepEqual([result.battery, result.consumptionNowW], [null, null]);
  }
});

test('at night the projection runs the battery down to the minimum level', () => {
  const now = local(6, 15, 22, 30);
  const samples = [sample(now - 60_000, { houseW: 1000, batteryW: 1500, batterySoc: 50 })];
  const result = outlook(now, { samples, tiltedWm2: radiation(now, 0) });
  assert.equal(result.battery!.minimumAt, local(6, 16, 1, 30));
  close(result.battery!.hoursLeftAvg15, 2);
  close(result.hours[23].soc, 35);      // half an hour of 22:00 left, then 23:00
  assert.equal(result.hours[40].soc, 20);
  assert.equal(result.hours[22].soc, 50);
  assert.equal(result.hours[22].projected, false);
  assert.equal(result.consumptionAvg15W, 1500);
});

test('surplus fills the battery up to 100 % and no further', () => {
  const now = local(6, 15, 12);
  const reading = meter(now, { pvW: 3000, batteryW: -2500 });
  const samples = [sample(now - 60_000, { houseW: 500 })];
  const result = outlook(now, { meter: reading, samples, tiltedWm2: radiation(now, 1000) });
  close(result.battery!.hoursToFull, 2);
  assert.deepEqual([result.battery!.hoursLeftNow, result.battery!.minimumAt], [null, null]);
  assert.equal(result.hours[18].soc, 100);
  assert.equal(result.consumptionNowW, 500);
});

test('the expected house load is that hour of the day, else the last 15 minutes', () => {
  const now = local(6, 15, 12);
  const samples = [
    sample(local(6, 13, 18), { houseW: 2000 }),
    sample(local(6, 14, 18, 30), { houseW: 1000 }),
    sample(now - 60_000, { houseW: 400, pvW: 1200 }),
  ];
  const { hours } = outlook(now, { samples });
  assert.equal(hours[18].houseW, 1500);
  assert.equal(hours[20].houseW, 400);
  assert.equal(hours[12].houseW, null);    // nothing recorded yet in the current hour
  assert.equal(hours[11].actualPvW, 1200);
});

test('the days of a clock change have 23 or 25 hours', (t) => {
  const before = process.env.TZ;
  process.env.TZ = 'Europe/London';
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
  for (const [month, day, hours] of [[3, 29, 47], [10, 25, 49], [3, 28, 47], [10, 24, 49]]) {
    const now = local(month, day, 12);
    const result = outlook(now, { tiltedWm2: radiation(now, 500) });
    assert.equal(result.hours.length, hours, `${month}/${day}`);
    assert.equal(result.hours.at(-1)!.at, local(month, day + 1, 23));
    close(result.todayForecastKwh! + result.tomorrowForecastKwh!, hours * 2.4);
  }
});

test('without a state of charge there is no battery estimate', () => {
  const now = local(6, 15, 12);
  assert.equal(outlook(now, { meter: meter(now, { batterySoc: 0, noSoc: true }) }).battery, null);
});
