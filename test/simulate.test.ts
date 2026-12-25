import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startDemoMeters } from '../src/server/meters/demo.ts';
import { loadAt, stepPlant } from '../src/server/sim/plant.ts';
import { initialState, simulate, simulateTick } from '../src/server/sim/simulate.ts';
import type { SimState } from '../src/server/sim/simulate.ts';
import type { ChargerState, Sample, Settings, SimulateRequest } from '../src/shared/types.ts';

const SETTINGS: Settings = {
  mode: 'off', minCurrentA: 6, maxCurrentA: 31, voltageV: 230,
  batteryFloorSoc: 0, importLimitW: 10_350, latitude: 0, longitude: 0,
  pvPeakKw: 0, panelTiltDeg: 30, panelAzimuthDeg: 0, systemEfficiencyPct: 80, inverterMaxKw: 0, batteryKwh: 0,
  gridWindowStartMin: 0, gridWindowEndMin: 0, gridWindowA: 6, surplusLookbackDays: 7,
  forecastProvider: 'open-meteo', forecastContact: '',
};
const hour = (h: number, day = 21) => new Date(2026, 5, day, h).getTime();
const SUN = { sunrise: hour(7), sunset: hour(21) };
const run = (request: SimulateRequest, recorded?: Sample[]) =>
  simulate(request, { settings: SETTINGS, sun: SUN, recorded });

function assertBalanced(series: Sample[]) {
  for (const s of series) {
    assert.ok(Math.abs(s.pvW + s.gridW + s.batteryW - s.houseW - s.carW) < 1e-6, `balance at ${s.at}`);
    assert.ok(s.gridW >= 0 && s.pvW >= 0, `export at ${s.at}`);
    assert.ok(s.batterySoc >= 0 && s.batterySoc <= 100 && Math.abs(s.batteryW) <= 6000);
    assert.ok(Number.isInteger(s.offeredA) && (s.offeredA === 0 || (s.offeredA >= 6 && s.offeredA <= 31)));
  }
}

function maxStep(series: Sample[]): number {
  return Math.max(...series.slice(1).map((s, i) => Math.abs(s.offeredA - series[i].offeredA)));
}

/** A recorded day with constant PV from midnight on and nothing else consuming. */
function constantDay(pvW: number, day: number): Sample[] {
  return Array.from({ length: 2880 }, (_, i) => ({
    at: hour(0, day) + i * 30_000, pvW, houseW: 0, gridW: 0, batteryW: 0, batterySoc: 100, carW: 0, offeredA: 0,
  }));
}

test('plant: battery takes the surplus, then PV is curtailed; grid covers an empty battery', () => {
  assert.deepEqual(stepPlant(50, 5000, 1000), { pvW: 5000, gridW: 0, batteryW: -4000, batterySoc: 50 + 1 / 3 });
  assert.deepEqual(stepPlant(100, 5000, 1000), { pvW: 1000, gridW: 0, batteryW: 0, batterySoc: 100 });
  assert.deepEqual(stepPlant(0, 0, 1000), { pvW: 0, gridW: 1000, batteryW: 0, batterySoc: 0 });
  assert.equal(stepPlant(50, 0, 8000).gridW, 2000);
});

test('plant: PV is zero outside daylight', () => {
  assert.equal(loadAt('sunny', SUN.sunrise - 1, SUN).pvW, 0);
  assert.equal(loadAt('sunny', SUN.sunset, SUN).pvW, 0);
  assert.equal(loadAt('sunny', hour(14), SUN).pvW, 6000);
});

test('every step balances, never exports, and is deterministic', () => {
  for (const scenario of ['sunny', 'cloudy', 'variable'] as const) {
    const first = run({ scenario });
    assert.equal(first.series.length, 2880);
    assertBalanced(first.series);
    assert.deepEqual(run({ scenario }), first);
  }
});

test('mode defaults to solar, request settings override, night is idle', () => {
  const { series, totals } = run({ scenario: 'sunny' });
  assert.ok(totals.carKwh > 0 && totals.carSolarKwh <= totals.carKwh);
  assert.ok(series.filter((s) => s.at < SUN.sunrise || s.at >= SUN.sunset).every((s) => s.carW === 0));
  assert.ok(series.filter((s) => s.at >= SUN.sunrise && s.at < SUN.sunset).every((s) => s.offeredA >= 6));
  assert.equal(run({ scenario: 'sunny', settings: { mode: 'off' } }).totals.carKwh, 0);
});

test('a sunny day charges more from the sun than a cloudy one', () => {
  const sunny = run({ scenario: 'sunny' }).totals;
  const cloudy = run({ scenario: 'cloudy' }).totals;
  assert.ok(sunny.carSolarKwh > cloudy.carSolarKwh * 3);
});

test('curtailed full battery: probes up from the minimum and then stays put', () => {
  const { series } = run({ scenario: 'recorded', startSoc: 100 }, constantDay(5000, 21));
  const day = series.filter((s) => s.at >= SUN.sunrise && s.at < SUN.sunset);
  assert.equal(day[0].offeredA, 6);
  assert.ok(maxStep(day) <= 2, `step of ${maxStep(day)} A`);
  // 5000 W is 21.7 A: after the climb it hovers there instead of flapping.
  assert.ok(day.slice(20).every((s) => s.offeredA >= 19 && s.offeredA <= 23));
  assertBalanced(series);
});

test('closed loop over a sunny day, car plugged in at noon with a full battery: no flapping', () => {
  const solar: Settings = { ...SETTINGS, mode: 'solar' };
  let state = initialState(100, loadAt('sunny', hour(0), SUN), 230);
  const series: Sample[] = [];
  for (let at = hour(7); at < SUN.sunset; at += 30_000) {
    const settings = at < hour(12) ? SETTINGS : solar;
    state = simulateTick({ previous: state, load: loadAt('sunny', at, SUN), settings, sun: SUN });
    if (at >= hour(12)) series.push(state.sample);
  }
  assert.ok(Math.max(...series.map((s) => s.offeredA)) >= 20);
  assert.ok(maxStep(series) <= 2, `step of ${maxStep(series)} A`);
});

/** Closed loop in which the charger's power reading is one tick older than the meter's. */
function lagged(settings: Settings, soc: number, pvW: number): Sample[] {
  const load = (i: number) => ({ at: hour(12) + i * 30_000, pvW, houseW: 500 });
  const states: SimState[] = [initialState(soc, load(0), 230), initialState(soc, load(0), 230)];
  for (let i = 1; i <= 60; i++) {
    const [before, previous] = states.slice(-2);
    const charger = { powerW: before.sample.carW, at: previous.sample.at };
    states.push(simulateTick({ previous, load: load(i), settings, sun: SUN, charger }));
  }
  return states.slice(2).map((s) => s.sample);
}

test('lagged charger power: solar settles on the surplus without oscillating', () => {
  const series = lagged({ ...SETTINGS, mode: 'solar' }, 50, 5000);
  assert.deepEqual([...new Set(series.slice(4).map((s) => s.offeredA))], [19]);
});

test('lagged charger power: fast respects a tight import limit without oscillating', () => {
  const series = lagged({ ...SETTINGS, mode: 'fast', importLimitW: 4600 }, 0, 0);
  assert.deepEqual([...new Set(series.map((s) => s.offeredA))], [17]);
  assert.ok(series.every((s) => s.gridW <= 4600));
});

test('recorded day replays stored PV, with the sun times moved to that day', () => {
  const recorded = constantDay(3000, 3);
  const { series } = run({ scenario: 'recorded' }, recorded);
  assert.equal(series.length, recorded.length);
  assert.equal(series[0].at, recorded[0].at);
  assert.ok(series.find((s) => s.at === hour(12, 3))!.offeredA >= 6);
  assert.equal(series.find((s) => s.at === hour(3, 3))!.offeredA, 0);
  assert.deepEqual(run({ scenario: 'recorded' }).series, []);
});

test('demo meters follow the plant in real time and see the car draw', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: hour(3) });
  let powerW = 0;
  const meters = startDemoMeters({ charger: () => ({ powerW }) as ChargerState });
  const idle = meters.read()!;
  powerW = 2300;
  t.mock.timers.tick(30_000);
  const charging = meters.read()!;
  assert.equal(charging.at, hour(3) + 30_000);
  assert.equal(charging.batteryW - idle.batteryW, 2300);
  assert.ok(charging.batterySoc < idle.batterySoc);
  await meters.close();
});

test('demo panels follow the sun times the controller uses, not a fixed 7 to 19', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: hour(12) });
  const night = startDemoMeters({ charger: () => ({ powerW: 0 }) as ChargerState, sun: () => ({ sunrise: hour(13), sunset: hour(14) }) });
  assert.equal(night.read()!.pvW, 0);
  await night.close();
});
