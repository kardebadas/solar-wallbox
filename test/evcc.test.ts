/** The import of an evcc database, against a small one made here. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { importEvcc } from '../src/server/store/evcc.ts';
import { local, memoryStore, NOW, sample } from './support.ts';

/** `[entity id, start of the quarter hour, kWh, returned kWh, SoC]` */
type Meter = [number, number, number, number?, number?];

/** Two solar strings named by evcc's `group`, the rest by name. */
const ENTITIES = [
  [1, 'virtual', 'home'], [2, 'virtual', 'grid'], [3, 'pv', 'roof east'], [4, 'pv', 'roof west'],
  [5, 'virtual', 'battery'], [6, 'virtual', 'loadpoint'], [7, 'meter', 'grid'],
] as const;

function fakeEvcc(t: TestContext, meters: Meter[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'evcc-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'evcc.db');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE entities (id INTEGER PRIMARY KEY, "group" TEXT, name TEXT);
    CREATE TABLE meters (meter INTEGER, ts INTEGER, energy REAL, return_energy REAL, soc_temp REAL)`);
  for (const entity of ENTITIES) db.prepare('INSERT INTO entities VALUES (?, ?, ?)').run(...entity);
  const insert = db.prepare('INSERT INTO meters VALUES (?, ?, ?, ?, ?)');
  for (const [id, at, kwh, back = 0, soc = null] of meters) insert.run(id, at / 1000, kwh, back, soc);
  db.close();
  return path;
}

const FIRST = local(6, 14, 10);
const SECOND = local(6, 14, 10, 15);

/** A quarter in which the battery charges and one in which it discharges; `swap` flips its columns. */
function twoQuarters(swap: boolean): Meter[] {
  const battery = (at: number, charge: number, discharge: number, soc: number): Meter =>
    swap ? [5, at, discharge, charge, soc] : [5, at, charge, discharge, soc];
  return [
    [1, FIRST, 0.1], [2, FIRST, 0.02, 0.01], [3, FIRST, 0.4], [4, FIRST, 0.35], [6, FIRST, 0.25], [7, FIRST, 9],
    battery(FIRST, 0.5, 0, 40),
    [1, SECOND, 0.2], [3, SECOND, 0.05], battery(SECOND, 0, 0.15, 45),
    battery(local(6, 14, 10, 30), 0, 0, 43),
  ];
}

const run = (path: string, store = memoryStore()) => ({ store, added: importEvcc(path, store, NOW) });

test('quarter hours become samples every 30 s with the same energy, either battery column charging', (t) => {
  for (const swap of [false, true]) {
    const { store, added } = run(fakeEvcc(t, twoQuarters(swap)));
    assert.equal(added, 60, 'the third quarter hour has neither house nor panels');
    const [first] = store.samples(FIRST, SECOND);
    assert.deepEqual(first, {
      at: FIRST, pvW: 3000, houseW: 400, gridW: 40, batteryW: -2000, batterySoc: 40, carW: 1000, offeredA: 0,
    });
    const second = store.samples(SECOND, SECOND + 900_000);
    assert.deepEqual([second.length, second[29].at, second[0].batteryW, second[0].gridW], [30, SECOND + 870_000, 600, 0]);
    const [hour] = store.history(2, NOW);
    assert.ok(Math.abs(hour.pvKwh - 0.8) < 1e-9 && Math.abs(hour.houseKwh - 0.3) < 1e-9);
  }
});

test('recorded quarter hours stay as they are, and a second import adds nothing', (t) => {
  const path = fakeEvcc(t, twoQuarters(false));
  const store = memoryStore();
  const recorded = sample(FIRST + 17_000, { pvW: 1234 });
  store.addSample(recorded);
  assert.equal(run(path, store).added, 30);
  assert.deepEqual(store.samples(FIRST, SECOND), [recorded]);
  assert.equal(run(path, store).added, 0);
});

test('data past the retention period is left out', (t) => {
  const old = local(6, 14, 10) - 2 * 365 * 86_400_000;
  assert.equal(run(fakeEvcc(t, [[1, old, 0.1], [3, old, 0.5]])).added, 0);
});

test('without a moving battery level the direction is not guessed', (t) => {
  const path = fakeEvcc(t, [[1, FIRST, 0.1], [3, FIRST, 0.5], [5, FIRST, 0.3, 0, 50], [5, SECOND, 0.3, 0, 50]]);
  const store = memoryStore();
  assert.throws(() => importEvcc(path, store, NOW), /soc_temp/);
  assert.deepEqual(store.samples(0, NOW), []);
});
