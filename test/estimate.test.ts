/** A charging wallbox that sends no live MeterValues: the loop estimates the car's power. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, houseW } from '../src/server/control/decide.ts';
import { withEstimate } from '../src/server/control/estimate.ts';
import { ControlLoop } from '../src/server/control/loop.ts';
import { stepPlant } from '../src/server/sim/plant.ts';
import { WHOLE_DAY } from '../src/shared/surplus.ts';
import type { ChargerState, MeterReading } from '../src/shared/types.ts';
import { local, memoryStore, NOW } from './support.ts';

const SILENT: ChargerState = {
  status: 'charging', powerW: 0, powerAt: NOW - 3_600_000, currentA: 0, offeredA: 10, sessionWh: 0,
};
const METER: MeterReading = { pvW: 4000, gridW: 0, batteryW: -1700, batterySoc: 50, at: NOW };
const OFFER = { offeredA: 10, voltageV: 230, meter: METER, now: NOW };

test('only a charging box with an old reading is estimated, never above the consumption', () => {
  assert.deepEqual(withEstimate(SILENT, OFFER), { ...SILENT, powerW: 2300, powerAt: NOW, powerEstimated: true });
  assert.equal(withEstimate(SILENT, { ...OFFER, offeredA: 20 }).powerW, 2300);
  assert.equal(withEstimate(SILENT, { ...OFFER, offeredA: 20, meter: null }).powerW, 4600);
  const stale = { ...METER, at: NOW - 600_000 };
  assert.equal(withEstimate(SILENT, { ...OFFER, offeredA: 20, meter: stale }).powerW, 4600);
  const live = { ...SILENT, powerW: 1400, powerAt: NOW - 30_000 };
  assert.equal(withEstimate(live, OFFER), live);
  const idle: ChargerState = { ...SILENT, status: 'suspendedEV' };
  assert.equal(withEstimate(idle, OFFER), idle);
});

test('the fresh 0 W of a charge just started is estimated, so fast mode is not stopped by the grid limit', () => {
  const started = { ...SILENT, powerAt: NOW, offeredA: 31 };
  const meter = { ...METER, pvW: 0, batteryW: 0, gridW: 9000 };
  const state = withEstimate(started, { ...OFFER, offeredA: 31, meter });
  assert.equal(state.powerW, 7130);
  const decision = decide({
    now: NOW, settings: { ...memoryStore().settings(), mode: 'fast' }, meter, sun: null,
    chargerPowerW: state.powerW, chargerPowerAt: state.powerAt, previousA: 31, previousReason: 'fast', changedAt: 0,
    learned: WHOLE_DAY, surplusAt: 0,
  });
  assert.deepEqual([decision.currentA, decision.reason], [31, 'fast']);
});

interface Site { pvW: number; soc: number; carMaxA?: number; }

/** The real controller closed over the plant, the charger silent about its power throughout. */
async function run({ pvW, soc, carMaxA = 32 }: Site) {
  let now = NOW;
  let batterySoc = soc;
  let offeredA = 0;
  const carW = () => Math.min(offeredA, carMaxA) * 230;
  const read = (): MeterReading => {
    const step = stepPlant(batterySoc, pvW, 300 + carW());
    batterySoc = step.batterySoc;
    return { ...step, at: now };
  };
  const charger = {
    state: () => ({ ...SILENT, offeredA }),
    setCurrent: async (amps: number) => void (offeredA = amps),
  };
  const sun = { sunrise: local(6, 15, 6), sunset: local(6, 15, 21) };
  const weather = { current: () => ({ provider: 'open-meteo' as const, fetchedAt: 0, days: [sun], hours: [], temperatureC: 0, cloudPct: 0 }) };
  const loop = new ControlLoop({
    meters: { read }, charger, store: memoryStore(), weather, decide, houseW, now: () => now,
    learned: () => WHOLE_DAY,
  });
  const offered: number[] = [];
  for (let i = 0; i < 60; i++, now += 30_000) {
    await loop.tick();
    offered.push(offeredA);
  }
  return { offered, settled: [...new Set(offered.slice(30))].sort(), state: loop.state() };
}

test('the current follows the surplus of a car that draws what is offered', async () => {
  const { settled, state } = await run({ pvW: 4000, soc: 50 });
  assert.deepEqual(settled, [16]);   // (4000 - 300) / 230
  assert.equal(state.charger.powerEstimated, true);
  assert.equal(state.charger.powerW, 3680);
  assert.equal(state.houseW, 300);
});

test('a car that draws less than offered does not make the current run away', async () => {
  const { offered } = await run({ pvW: 4000, soc: 50, carMaxA: 8 });
  assert.ok(Math.max(...offered) <= 17, `${Math.max(...offered)} A`);   // never above what the panels give
});

test('with a full battery the probe climbs to what the panels give and stays there', async () => {
  const { settled, offered } = await run({ pvW: 4000, soc: 100 });
  assert.ok(Math.max(...offered) <= 17);
  assert.ok(settled.every((amps) => amps === 16 || amps === 17), `${settled}`);
});

test('probing stays near the draw of a car that takes less', async () => {
  const { offered } = await run({ pvW: 6000, soc: 100, carMaxA: 8 });
  assert.ok(Math.max(...offered) <= 11, `${Math.max(...offered)} A`);
});
