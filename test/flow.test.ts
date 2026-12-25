import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChargerState, LiveState, MeterReading } from '../src/shared/types.ts';
import { along, describe, particles, scene, type Curve } from '../src/web/components/flow/model.ts';

const at = new Date(2026, 5, 1, 12).getTime();
const meter: MeterReading = { pvW: 3000, gridW: -400, batteryW: -900, batterySoc: 62, at };
const charger = { status: 'charging', powerW: 1400 } as ChargerState;
const live = (patch: Partial<LiveState> = {}): LiveState =>
  ({ at, meter, houseW: 300, charger, weather: null, ...patch }) as LiveState;

test('the scene names the direction of each flow and the state of the car', () => {
  const view = scene(live());
  assert.deepEqual([view.nodes.grid.note, view.nodes.battery.note], ['exporting', 'charging']);
  assert.deepEqual([view.sky, view.car, view.stale], ['producing', 'charging', false]);
  assert.match(describe(view), /Grid: 400 W exporting.*Battery 62%: 900 W charging/);
});

test('night, stale readings and missing meters are told apart', () => {
  const dark = { ...meter, pvW: 0 };
  const sun = { sunrise: new Date(2026, 5, 1, 6).getTime(), sunset: new Date(2026, 5, 1, 21).getTime() };
  const weather = { days: [sun] } as LiveState['weather'];
  assert.equal(scene(live({ meter: dark, weather })).sky, 'dim');
  assert.equal(scene(live({ meter: dark, weather, at: sun.sunset })).sky, 'night');
  assert.equal(scene(live({ at: at + 100_000 })).stale, true);
  assert.equal(scene(live({ meter: null })).nodes.house.watts, null);
});

test('particles stop near 0 W and get faster and denser with power', () => {
  assert.equal(particles(30).active, false);
  assert.deepEqual(particles(null).layers, [0, 0, 0]);
  assert.ok(particles(-6000).rate > particles(800).rate);
  assert.deepEqual(particles(6000).layers, [1, 1, 1]);
  assert.deepEqual(particles(300).layers, [1, 0, 0]);
});

test('a reversed line travels from the inverter to the node', () => {
  const curve: Curve = [[0, 0], [10, 0], [20, 0], [30, 0]];
  assert.deepEqual(along(curve, false), { d: 'M0,0C10,0 20,0 30,0', x: 15, y: 0, angle: 0 });
  assert.deepEqual(along(curve, true), { d: 'M30,0C20,0 10,0 0,0', x: 15, y: 0, angle: 180 });
});

test('a source without a battery level shows none, not 0%', () => {
  const view = scene(live({ meter: { ...meter, batterySoc: 0, noSoc: true } }));
  assert.deepEqual([view.soc, view.nodes.battery.label], [null, 'Battery']);
});
