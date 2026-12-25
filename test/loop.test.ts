import assert from 'node:assert/strict';
import { test } from 'node:test';
import { METER_STALE_MS } from '../src/shared/limits.ts';
import type { ChargerStatus, MeterReading, Mode } from '../src/shared/types.ts';
import type { ControlInput } from '../src/server/contracts.ts';
import { ControlLoop, type LoopDeps } from '../src/server/control/loop.ts';
import { WHOLE_DAY } from '../src/shared/surplus.ts';
import { sunOn } from '../src/shared/time.ts';
import { fakeCharger, local, memoryStore, NOW } from './support.ts';

const meter: MeterReading = { pvW: 4000, gridW: 0, batteryW: -100, batterySoc: 80, at: NOW };

function setup(overrides: Partial<LoopDeps> = {}) {
  const charger = fakeCharger(1400);
  const store = memoryStore();
  const loop = new ControlLoop({
    meters: { read: () => meter },
    charger,
    store,
    weather: { current: () => null },
    decide: () => ({ currentA: 10, surplusW: 2300, reason: 'surplus' }),
    houseW: () => 500,
    learned: () => WHOLE_DAY,
    now: () => NOW,
    ...overrides,
  });
  return { charger, store, loop };
}

test('a tick commands the charger and publishes; only timer ticks record', async () => {
  const { charger, store, loop } = setup();
  const seen: number[] = [];
  loop.subscribe((state) => seen.push(state.decision.currentA));
  await loop.tick();
  assert.deepEqual(store.samples(0, NOW + 1000), []);
  loop.start(3_600_000);
  await loop.stop();
  assert.deepEqual(charger.commands.slice(0, 1), [10]);
  assert.equal(seen[0], 10);
});

test('a timer tick records what was measured and commanded', async () => {
  const { store, loop } = setup();
  const published = new Promise<void>((resolve) => loop.subscribe(() => resolve()));
  loop.start(3_600_000);
  await published;
  const [recorded] = store.samples(0, NOW + 1000);
  assert.equal(recorded.carW, 1400);
  assert.equal(recorded.offeredA, 10);
  assert.equal(recorded.houseW, 500);
  await loop.stop();
});

test('no sample and no house load without a meter', async () => {
  const { store, loop } = setup({ meters: { read: () => null } });
  const published = new Promise<void>((resolve) => loop.subscribe(() => resolve()));
  loop.start(3_600_000);
  await published;
  assert.equal(loop.state().houseW, 0);
  assert.deepEqual(store.samples(0, NOW + 1000), []);
  await loop.stop();
});

/** A charger whose commands stay pending until released. */
function slowCharger() {
  const commands: number[] = [];
  const pending: (() => void)[] = [];
  let active = 0;
  let most = 0;
  const setCurrent = async (amps: number) => {
    commands.push(amps);
    most = Math.max(most, ++active);
    await new Promise<void>((resolve) => pending.push(resolve));
    active--;
  };
  const release = () => pending.shift()?.();
  return { charger: { ...fakeCharger(), setCurrent }, commands, release, most: () => most };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('ticks never overlap, and requests during one run a single extra tick', async () => {
  const slow = slowCharger();
  const { loop } = setup({ charger: slow.charger });
  const done = Promise.all([loop.tick(), loop.tick(), loop.tick()]);
  for (let i = 0; i < 4; i++) {
    await settle();
    slow.release();
  }
  await done;
  assert.equal(slow.commands.length, 1); // all three arrived before the tick began
  const first = loop.tick();
  await settle();
  void loop.tick();
  void loop.tick();
  for (let i = 0; i < 4; i++) {
    slow.release();
    await settle();
  }
  await first;
  assert.equal(slow.commands.length, 3);
  assert.equal(slow.most(), 1);
});

test('shutdown waits for the tick in flight, then sets 0 A and ticks no more', async () => {
  const slow = slowCharger();
  const { loop } = setup({ charger: slow.charger });
  void loop.tick();
  await settle();
  const stopped = loop.stop();
  await settle();
  assert.deepEqual(slow.commands, [10]);
  slow.release();
  await settle();
  slow.release();
  await stopped;
  await loop.tick();
  assert.deepEqual(slow.commands, [10, 0]);
});

test('a charger that rejects the command does not stop the loop', async (t) => {
  t.mock.method(console, 'error', () => {});
  const charger = { ...fakeCharger(), setCurrent: async () => Promise.reject(new Error('refused')) };
  const { loop } = setup({ charger });
  await loop.tick();
  assert.equal(loop.state().decision.currentA, 10);
  await loop.stop();
});

test('the controller is told when the offered current last changed, and why', async () => {
  const inputs: ControlInput[] = [];
  let clock = NOW;
  let amps = 10;
  const decide: LoopDeps['decide'] = (input) => {
    inputs.push(input);
    return { currentA: amps, surplusW: 0, reason: 'surplus' };
  };
  const { loop } = setup({ decide, now: () => clock });
  for (const next of [10, 10, 12, 12]) {
    amps = next;
    await loop.tick();
    clock += 30_000;
  }
  assert.deepEqual(inputs.map((i) => i.changedAt), [0, NOW, NOW, NOW + 60_000]);
  assert.deepEqual(inputs.map((i) => i.previousA), [0, 10, 10, 12]);
  assert.equal(inputs[1].previousReason, 'surplus');
  assert.equal(inputs[0].chargerPowerAt, NOW - 5000);
});

test('a stale meter reading is not recorded', async () => {
  const stale = { ...meter, at: NOW - METER_STALE_MS - 1 };
  for (const [reading, rows] of [[stale, 0], [{ ...meter, at: NOW - METER_STALE_MS }, 1]] as const) {
    const { store, loop } = setup({ meters: { read: () => reading } });
    const published = new Promise<void>((resolve) => loop.subscribe(() => resolve()));
    loop.start(3_600_000);
    await published;
    assert.equal(store.samples(0, NOW + 1000).length, rows);
    await loop.stop();
  }
});

test('a command that never settles is given up, and shutdown still sends 0 A', async (t) => {
  t.mock.method(console, 'error', () => {});
  const commands: number[] = [];
  const setCurrent = (amps: number) => (commands.push(amps), new Promise<void>(() => {}));
  const { loop } = setup({ charger: { ...fakeCharger(), setCurrent }, commandTimeoutMs: 5 });
  await loop.tick();
  await loop.tick();
  await loop.stop();
  assert.deepEqual(commands, [10, 10, 0]);
});

test('the sun times are those of the current date, not the first entry', () => {
  const day = (date: number) => ({ sunrise: local(6, date, 6), sunset: local(6, date, 21) });
  const weather = {
    provider: 'open-meteo' as const, fetchedAt: 0, days: [day(14), day(15)], hours: [], temperatureC: 0, cloudPct: 0,
  };
  assert.deepEqual(sunOn(weather, NOW), day(15));
  assert.equal(sunOn(weather, local(6, 20, 12)), null);
});

/** Ticks once per status and returns the mode published after the last one. */
async function modeAfter(mode: Mode, statuses: ChargerStatus[]): Promise<Mode> {
  const charger = fakeCharger();
  let status = statuses[0];
  const { loop, store } = setup({ charger: { ...charger, state: () => ({ ...charger.state(), status }) } });
  store.saveSettings({ ...store.settings(), mode });
  for (status of statuses) await loop.tick();
  assert.equal(store.settings().mode, loop.state().settings.mode);
  return loop.state().settings.mode;
}

test('unplugging the car ends fast mode, and only fast mode', async () => {
  for (const plugged of ['preparing', 'charging', 'suspendedEV', 'suspendedEVSE', 'finishing'] as const) {
    assert.equal(await modeAfter('fast', [plugged, 'available']), 'solar', plugged);
  }
  assert.equal(await modeAfter('off', ['charging', 'available']), 'off');
});

test('a lost connection or a restart is not an unplug', async () => {
  assert.equal(await modeAfter('fast', ['available']), 'fast');
  assert.equal(await modeAfter('fast', ['available', 'preparing', 'charging']), 'fast');
  assert.equal(await modeAfter('fast', ['charging', 'offline', 'unavailable', 'available']), 'fast');
});
