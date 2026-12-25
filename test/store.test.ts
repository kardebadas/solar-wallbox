import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carSolarW } from '../src/shared/energy.ts';
import { startOfHour } from '../src/shared/time.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import type { Settings } from '../src/shared/types.ts';
import { local, memoryStore, NOW, sample } from './support.ts';

const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('retention keeps exactly twelve months', () => {
  const store = memoryStore();
  const limit = new Date(2025, 5, 15, 12).getTime();
  for (const at of [limit - 1000, limit, NOW]) store.addSample(sample(at));
  const old = store.start(limit - 3_600_000, 0);
  store.stop(old, limit - 1000, 100);
  const kept = store.start(limit - 1000, 100);
  store.stop(kept, limit, 200);
  store.prune(NOW);
  assert.deepEqual(store.samples(0, NOW + 1000).map((s) => s.at), [limit, NOW]);
  assert.deepEqual(store.sessions(366, limit).map((s) => s.id), [kept]);
});

test('solar share of the car power is what neither battery nor grid supplied', () => {
  assert.equal(carSolarW({ carW: 3000, batteryW: -500, gridW: -100 }), 3000);
  assert.equal(carSolarW({ carW: 3000, batteryW: 1000, gridW: 500 }), 1500);
  assert.equal(carSolarW({ carW: 3000, batteryW: 4000, gridW: 0 }), 0);
});

test('history buckets by hour up to two days, by day beyond, with energy per 30 s', () => {
  const store = memoryStore();
  const values = { pvW: 6000, houseW: 600, carW: 3000, gridW: 1200, batteryW: -2400 };
  store.addSample(sample(local(6, 14, 23, 59, 30), values));
  store.addSample(sample(local(6, 15, 10, 0, 0), values));
  store.addSample(sample(local(6, 15, 10, 0, 30), { gridW: -1200, batteryW: 2400 }));

  const hourly = store.history(2, NOW);
  assert.deepEqual(hourly.map((b) => b.start), [local(6, 14, 23), local(6, 15, 10)]);
  const [, ten] = hourly;
  close(ten.pvKwh, 0.05);
  close(ten.houseKwh, 0.005);
  close(ten.carKwh, 0.025);
  close(ten.carSolarKwh, 0.015);
  close(ten.importKwh, 0.01);
  close(ten.exportKwh, 0.01);
  close(ten.chargeKwh, 0.02);
  close(ten.dischargeKwh, 0.02);

  assert.deepEqual(store.history(3, NOW).map((b) => b.start), [local(6, 14), local(6, 15)]);
  assert.deepEqual(store.history(1, NOW).map((b) => b.start), [local(6, 15, 10)]);
});

test('the repeated hour at the end of summer time stays two hours', () => {
  const before = process.env.TZ;
  process.env.TZ = 'Europe/London';
  const first = Date.UTC(2026, 9, 25, 0, 10); // 01:10 summer time
  assert.equal(startOfHour(first + 3_600_000) - startOfHour(first), 3_600_000);
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
});

test('sessions: newest first, meter energy when finished, samples while open', () => {
  const store = memoryStore();
  const first = store.start(local(6, 15, 9), 1000);
  store.addSample(sample(local(6, 15, 9, 1), { carW: 3000, gridW: 750 }));
  store.stop(first, local(6, 15, 9, 30), 3500);
  const second = store.start(local(6, 15, 11), 3500);
  store.addSample(sample(local(6, 15, 11, 1), { carW: 6000 }));
  const sessions = store.sessions(1, NOW);
  assert.deepEqual(sessions.map((s) => [s.id, s.end, s.solarPct]), [
    [second, null, 100],
    [first, local(6, 15, 9, 30), 75],
  ]);
  close(sessions[0].kwh, 0.05);
  close(sessions[1].kwh, 2.5);
});

test('a new transaction closes one that was never stopped', () => {
  const store = memoryStore();
  store.start(local(6, 15, 8), 1000);
  store.start(local(6, 15, 9), 1600);
  const [, stale] = store.sessions(1, NOW);
  assert.equal(stale.end, local(6, 15, 9));
  close(stale.kwh, 0.6);
});

test('a failing daily clean-up is logged, not thrown', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const log = t.mock.method(console, 'error', () => {});
  const store = memoryStore();
  t.mock.method(store, 'prune', () => {
    throw new Error('database is locked');
  });
  t.mock.timers.tick(24 * 3_600_000);
  assert.equal(log.mock.callCount(), 1);
});

test('settings stored before a field existed get its default', () => {
  const store = memoryStore();
  store.saveSettings({ mode: 'off', maxCurrentA: 16 } as Settings);
  assert.deepEqual(store.settings(), { ...DEFAULT_SETTINGS, mode: 'off', maxCurrentA: 16 });
});

test('settings fall back to the defaults until saved', () => {
  const store = memoryStore({ latitude: 10 });
  assert.equal(store.settings().latitude, 10);
  store.saveSettings({ ...store.settings(), mode: 'off' });
  assert.equal(store.settings().mode, 'off');
});
