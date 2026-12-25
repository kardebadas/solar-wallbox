import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { buildApp } from '../src/server/api/routes.ts';
import { databasePath, loadConfig } from '../src/server/config.ts';
import { startSources } from '../src/server/meters/source.ts';
import { defaultSource } from '../src/server/meters/sourceRules.ts';
import { Store } from '../src/server/store/db.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import { surplusReports } from '../src/server/surplus.ts';
import { startSystem, type System } from '../src/server/system.ts';
import type { SystemInput } from '../src/shared/system.ts';
import { memoryStore, memorySystem, NOW, systemSeed, noWeather } from './support.ts';

const zoneBefore = process.env.TZ;

function restoreZone(t: TestContext): void {
  t.after(() => {
    if (zoneBefore === undefined) delete process.env.TZ;
    else process.env.TZ = zoneBefore;
  });
}

async function setup(t: TestContext, system: (store: Store) => System) {
  restoreZone(t);
  const store = memoryStore();
  const identified: string[] = [];
  const app = await buildApp({
    store,
    loop: { state: () => ({}) as never, subscribe: () => () => {}, tick: async () => {} },
    weather: noWeather,
    simulate: () => ({}) as never,
    surplus: surplusReports(store),
    sources: startSources({ store, seed: defaultSource(null, 'solar') }),
    system: system(store),
    charger: { identify: ({ stationId, idTag }) => identified.push(`${stationId}/${idTag}`), connectedId: () => 'BOX1' },
    ocppPort: 9000,
  });
  const basic = (password: string) => ({ authorization: `Basic ${Buffer.from(`x:${password}`).toString('base64')}` });
  const put = (payload: object, headers: Record<string, string> = {}, url = '/api/system') =>
    app.inject({ method: 'PUT', url, payload, headers });
  const get = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers });
  return { app, store, identified, basic, put, get };
}

const input: SystemInput =
  { timezone: 'Asia/Tokyo', stationId: ' BOX2 ', idTag: '', allowedHosts: ['Charger.example.org'] };

test('the environment seeds the settings once; after that they alone count', (t) => {
  restoreZone(t);
  const store = memoryStore();
  const first = loadConfig({ TZ: 'Europe/London', STATION_ID: 'BOX1', ALLOWED_HOSTS: 'a.example', UI_PASSWORD: 'pw' });
  const system = startSystem(store, first.seeds.system);
  assert.deepEqual(system.view(),
    { timezone: 'Europe/London', stationId: 'BOX1', idTag: 'solar-wallbox', allowedHosts: ['a.example'], hasPassword: true });
  assert.ok(!system.current().passwordHash.includes('pw'));
  const later = loadConfig({ TZ: 'Asia/Tokyo', STATION_ID: 'BOX9' });
  assert.deepEqual(startSystem(store, later.seeds.system).view(), system.view());
  assert.equal(process.env.TZ, 'Europe/London');
});

test('a location from the environment is seeded without hiding later saves', () => {
  const store = memoryStore();
  store.seedSettings({});
  store.seedSettings({ latitude: 40, longitude: 10 });
  assert.deepEqual([store.settings().latitude, store.settings().maxCurrentA], [40, DEFAULT_SETTINGS.maxCurrentA]);
  store.seedSettings({ latitude: 1, longitude: 1 });
  assert.equal(store.settings().latitude, 40);
  store.saveSettings({ ...store.settings(), latitude: 50 });
  store.seedSettings({ latitude: 40, longitude: 10 });
  assert.equal(store.settings().latitude, 50);
});

test('system settings apply at once: time zone, charger, hosts and password', async (t) => {
  const { put, get, basic, identified } = await setup(t, (store) => memorySystem(store));
  const host = { host: 'charger.example.org' };
  assert.equal((await get('/api/state', host)).statusCode, 403);
  const response = await put({ ...input, password: 'secret' });
  assert.deepEqual(response.json(), {
    timezone: 'Asia/Tokyo', stationId: 'BOX2', idTag: 'solar-wallbox',
    allowedHosts: ['charger.example.org'], hasPassword: true,
  });
  assert.equal(new Date(NOW).getTimezoneOffset(), -540);
  assert.deepEqual(identified, ['BOX2/solar-wallbox']);
  assert.equal((await get('/api/system')).statusCode, 401);
  assert.equal((await get('/api/system', basic('wrong'))).statusCode, 401);
  for (let i = 0; i < 2; i += 1) assert.equal((await get('/api/system', { ...basic('secret'), ...host })).statusCode, 200);
  assert.equal((await put(input, basic('secret'))).json().hasPassword, true);   // absent = keep
  assert.equal((await put({ ...input, password: 'other' }, basic('secret'))).statusCode, 200);
  assert.equal((await get('/api/system', basic('secret'))).statusCode, 401);
  assert.equal((await put({ ...input, password: '' }, basic('other'))).json().hasPassword, false);
  assert.equal((await get('/api/system')).statusCode, 200);
});

test('a change that would lock its author out, or makes no sense, is refused', async (t) => {
  const { put, get } = await setup(t, (store) => memorySystem(store, { allowedHosts: ['charger.example.org'] }));
  const headers = { host: 'charger.example.org:443' };
  const refused = await put({ ...input, allowedHosts: ['other.example.org'] }, headers);
  assert.equal(refused.statusCode, 400);
  assert.match(refused.json().message, /charger\.example\.org/);
  for (const bad of [{ timezone: 'Mars/Base' }, { timezone: '+01:00' }, { idTag: 'x'.repeat(21) },
    { allowedHosts: ['https://x'] }, { colour: 'red' }]) {
    assert.equal((await put({ ...input, ...bad }, headers)).statusCode, 400, JSON.stringify(bad));
  }
  assert.deepEqual((await get('/api/system')).json().allowedHosts, ['charger.example.org']);
  // From a local address any list is fine: that way in stays open.
  assert.equal((await put({ ...input, allowedHosts: [] }, { host: 'pi.local' })).statusCode, 200);
});

test('health and info; only health needs no password', async (t) => {
  const { get, basic } = await setup(t, (store) => memorySystem(store, { password: 'pw' }));
  assert.deepEqual((await get('/api/health?x=1')).json(), { ok: true });
  assert.equal((await get('/api/health', { host: 'evil.example' })).statusCode, 403);
  for (const url of ['/api/info', '/api/source', '/api/system']) assert.equal((await get(url)).statusCode, 401, url);
  assert.deepEqual((await get('/api/info', basic('pw'))).json(), { ocppPort: 9000, stationId: 'BOX1' });
});

test('the source routes check the body and never return the password', async (t) => {
  const { app, put, get } = await setup(t, (store) => memorySystem(store));
  const source = { ...defaultSource('mqtt://127.0.0.1:1', 'solar'), username: 'me', password: 'hunter2' };
  t.mock.method(console, 'error', () => {});
  t.after(async () => void (await put(defaultSource(null, 'solar'), {}, '/api/source')));
  const saved = await put(source, {}, '/api/source');
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().hasPassword, true);
  assert.ok(!saved.body.includes('hunter2') && !(await get('/api/source')).body.includes('hunter2'));
  for (const bad of [{ pollSeconds: 1 }, { type: 'serial' }, { metrics: {} }, { extra: 1 }]) {
    assert.equal((await put({ ...source, ...bad }, {}, '/api/source')).statusCode, 400, JSON.stringify(bad));
  }
  const tried = await app.inject({ method: 'POST', url: '/api/source/test', payload: source });
  assert.match(tried.json().error, /ECONNREFUSED/);
});

test('a forgotten password can be removed from outside the server', (t) => {
  restoreZone(t);
  const dir = mkdtempSync(join(tmpdir(), 'solar-wallbox-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = () => execFileSync(process.execPath, ['tools/reset-password.ts'], { env: { DATA_DIR: dir } }).toString();
  assert.match(run(), /nothing is stored/);
  const store = new Store(databasePath(dir, false), DEFAULT_SETTINGS);
  t.after(() => store.close());
  const system = startSystem(store, systemSeed({ password: 'pw' }));
  assert.match(run(), /password removed/);
  assert.equal(system.view().hasPassword, false);
});
