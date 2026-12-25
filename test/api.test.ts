import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveState, SimulateResult } from '../src/shared/types.ts';
import { buildApp, type ApiDeps } from '../src/server/api/routes.ts';
import { startSources } from '../src/server/meters/source.ts';
import { defaultSource } from '../src/server/meters/sourceRules.ts';
import type { SystemSeed } from '../src/server/system.ts';
import type { Simulate } from '../src/server/api/simulate.ts';
import { surplusReports } from '../src/server/surplus.ts';
import { local, memoryStore, memorySystem, noWeather, NOW, sample } from './support.ts';

const live = { at: NOW, houseW: 123 } as LiveState;
const result: SimulateResult = { series: [], totals: { carKwh: 1, carSolarKwh: 1, importKwh: 0, pvKwh: 2 } };

async function setup(overrides: Partial<ApiDeps> = {}, system: Partial<SystemSeed> = {}) {
  const calls = { ticks: 0, refreshes: 0, bases: [] as Parameters<Simulate>[1][] };
  const store = memoryStore();
  const app = await buildApp({
    store,
    loop: { state: () => live, subscribe: () => () => {}, tick: async () => void calls.ticks++ },
    weather: { ...noWeather, refresh: async () => void calls.refreshes++ },
    simulate: (_request, base) => (calls.bases.push(base), result),
    surplus: surplusReports(store),
    sources: startSources({ store, seed: defaultSource(null, 'solar') }),
    system: memorySystem(store, system),
    charger: { identify: () => {}, connectedId: () => null },
    ocppPort: 8887,
    now: () => NOW,
    ...overrides,
  });
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/settings', payload });
  const simulate = (payload: object) => app.inject({ method: 'POST', url: '/api/simulate', payload });
  return { app, store, calls, put, simulate };
}

test('settings are saved and applied at once', async () => {
  const { store, calls, put } = await setup();
  const response = await put({ mode: 'fast', maxCurrentA: 16 });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().mode, 'fast');
  assert.equal(store.settings().maxCurrentA, 16);
  assert.deepEqual([calls.ticks, calls.refreshes], [1, 0]);
  await put({ latitude: 40 });
  assert.equal(calls.refreshes, 1);
  await put({ panelTiltDeg: 15 });
  await put({ panelAzimuthDeg: -90 });
  await put({ pvPeakKw: 6, gridWindowStartMin: 600, gridWindowEndMin: 1080, gridWindowA: 10 });
  assert.equal(calls.refreshes, 4);
  assert.equal(store.settings().gridWindowEndMin, 1080);
  await put({ forecastProvider: 'forecast-solar' });
  assert.equal(calls.refreshes, 5);
});

test('MET Norway is saved only with a contact, and the state of the forecast is served', async () => {
  const { app, store, put } = await setup();
  const refused = await put({ forecastProvider: 'met-norway' });
  assert.equal(refused.statusCode, 400);
  assert.match(refused.json().message, /contact/);
  for (const bad of [{ forecastProvider: 'other' }, { forecastContact: 'a\nb' }, { forecastContact: 'x'.repeat(201) }]) {
    assert.equal((await put(bad)).statusCode, 400, JSON.stringify(bad));
  }
  assert.equal(store.settings().forecastProvider, 'open-meteo');
  assert.equal((await put({ forecastProvider: 'met-norway', forecastContact: 'https://example.org' })).statusCode, 200);
  assert.equal((await put({ forecastContact: ' ' })).statusCode, 400);
  const status = await app.inject({ url: '/api/forecast/status' });
  assert.deepEqual(status.json(), { provider: 'open-meteo', fetchedAt: null, error: null });
});

test('bad settings are refused and nothing changes', async () => {
  const { store, calls, put } = await setup();
  const before = store.settings();
  const bad = [
    { colour: 'red' }, { mode: 'turbo' }, { minCurrentA: 5 }, { maxCurrentA: 33 }, { minCurrentA: 6.5 },
    { minCurrentA: '8' }, { latitude: null }, { latitude: 91 }, { minCurrentA: 20, maxCurrentA: 10 },
    { pvPeakKw: -1 }, { pvPeakKw: 101 }, { panelTiltDeg: 91 }, { panelAzimuthDeg: 181 }, { systemEfficiencyPct: 29 },
    { inverterMaxKw: 101 }, { batteryKwh: 501 }, { gridWindowStartMin: 1440 }, { gridWindowEndMin: 1.5 },
    { gridWindowA: 5 }, { gridWindowA: 33 },
  ];
  for (const payload of bad) assert.equal((await put(payload)).statusCode, 400, JSON.stringify(payload));
  await put({ maxCurrentA: 10 });
  assert.equal((await put({ minCurrentA: 11 })).statusCode, 400);
  assert.deepEqual(store.settings(), { ...before, maxCurrentA: 10 });
  assert.equal(calls.ticks, 1);
});

test('only JSON bodies are accepted', async () => {
  const { app, store } = await setup();
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
    const response = await app.inject({
      method: 'PUT', url: '/api/settings', headers: { 'content-type': type }, payload: '{"mode":"off"}',
    });
    assert.equal(response.statusCode, 415, type);
  }
  assert.equal(store.settings().mode, 'solar');
});

test('a password protects every route', async () => {
  const { app } = await setup({}, { password: 'se:cret' });
  const basic = (credentials: string) => ({ authorization: `Basic ${Buffer.from(credentials).toString('base64')}` });
  for (const url of ['/api/state', '/api/events', '/anything']) {
    const response = await app.inject({ url });
    assert.equal(response.statusCode, 401, url);
    assert.match(String(response.headers['www-authenticate']), /^Basic /);
  }
  for (const headers of [basic('me:wrong'), basic('se:cret'), { authorization: 'Bearer se:cret' }]) {
    assert.equal((await app.inject({ url: '/api/state', headers })).statusCode, 401);
  }
  assert.equal((await app.inject({ url: '/api/state', headers: basic('me:se:cret') })).statusCode, 200);
});

test('only local or listed host names are served', async () => {
  const { app } = await setup({}, { allowedHosts: ['charger.example.org'] });
  const status = async (host: string) => (await app.inject({ url: '/api/state', headers: { host } })).statusCode;
  const good = ['127.0.0.1:7070', '10.1.2.3', '[::1]:7070', 'localhost', 'pi.local:7070', 'nas.lan', 'Charger.Example.org'];
  for (const host of good) assert.equal(await status(host), 200, host);
  for (const host of ['evil.example', 'evil.example:7070', 'localhost.evil.example', 'x@127.0.0.1:1:2']) {
    assert.equal(await status(host), 403, host);
  }
  const put = await app.inject({
    method: 'PUT', url: '/api/settings', headers: { host: 'evil.example' }, payload: { mode: 'fast' },
  });
  assert.equal(put.statusCode, 403);
});

test('history and sessions take 1 to 366 days', async () => {
  const { app, store } = await setup();
  store.addSample(sample(local(6, 15, 10), { pvW: 1000 }));
  assert.equal((await app.inject({ url: '/api/history?days=366' })).json().length, 1);
  assert.deepEqual((await app.inject({ url: '/api/sessions?days=1' })).json(), []);
  for (const query of ['days=0', 'days=367', 'days=1.5', 'days=abc', 'days=1&days=2']) {
    assert.equal((await app.inject({ url: `/api/history?${query}` })).statusCode, 400, query);
  }
});

test('the outlook covers today and tomorrow', async () => {
  const { app, store } = await setup({
    weather: { ...noWeather, tiltedWm2: () => new Map([[local(6, 15, 3), 0], [local(6, 15, 12), 500]]) },
  });
  store.saveSettings({ ...store.settings(), pvPeakKw: 5 });
  store.addSample(sample(local(6, 15, 9), { pvW: 3600 }));
  store.addSample(sample(local(6, 9, 10), { houseW: 700 }));
  const outlook = (await app.inject({ url: '/api/outlook' })).json();
  assert.equal(outlook.hours.length, 48);
  assert.equal(outlook.hours[12].forecastPvW, 2000);
  assert.equal(outlook.todayForecastKwh, 2);
  assert.ok(Math.abs(outlook.todayActualKwh - 0.03) < 1e-9);
  assert.equal(outlook.hours[34].houseW, 700);   // tomorrow at 10, from six days ago
  assert.equal(outlook.battery, null);
});

test('the surplus hours are learned from the recorded days', async () => {
  const { app, store } = await setup();
  for (let minute = 8 * 60; minute < 17 * 60; minute += 15) {
    store.addSample(sample(local(6, 14, 0, minute), { pvW: minute >= 600 && minute < 720 ? 3000 : 200, houseW: 300 }));
  }
  const report = (await app.inject({ url: '/api/surplus' })).json();
  assert.deepEqual(report.window, { daysUsed: 1, daysWithSurplus: 1, source: 'history', startMin: 600, endMin: 720 });
  const [day] = report.days;
  assert.deepEqual(
    [day.day, day.productionStart, day.surplusStart, day.surplusEnd, day.points.length],
    [local(6, 14), 480, 600, 720, 36],
  );
});

test('simulate gets the stored settings, the sun and the recorded day', async () => {
  const { store, calls, simulate } = await setup();
  store.addSample(sample(local(6, 14, 10), { pvW: 1000 }));
  assert.deepEqual((await simulate({ scenario: 'recorded', date: '2026-06-14' })).json(), result);
  const [base] = calls.bases;
  assert.equal(base.recorded?.length, 1);
  assert.equal(base.sun.sunrise, local(6, 14, 7, 30));
  assert.equal(base.settings.maxCurrentA, 31);
  assert.equal((await simulate({ scenario: 'recorded' })).statusCode, 400);
  assert.equal((await simulate({ scenario: 'recorded', date: '2026-06-01' })).statusCode, 404);
  for (const bad of [{}, { scenario: 'rain' }, { scenario: 'sunny', date: '2026-02-31' }, { scenario: 'sunny', startSoc: 101 }]) {
    assert.equal((await simulate(bad)).statusCode, 400, JSON.stringify(bad));
  }
  const contradiction = { scenario: 'sunny', settings: { minCurrentA: 20, maxCurrentA: 10 } };
  assert.equal((await simulate(contradiction)).statusCode, 400);
});

test('events stream the state and end when the app closes', async () => {
  const { app } = await setup();
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const response = await fetch(`${url}/api/events`);
  assert.equal(response.headers.get('content-type'), 'text/event-stream');
  const reader = response.body!.getReader();
  const { value } = await reader.read();
  assert.equal(new TextDecoder().decode(value), `data: ${JSON.stringify(live)}\n\n`);
  await app.close();
  assert.equal((await reader.read()).done, true);
});

test('a tick that publishes while the app closes is ignored', async () => {
  let publish: (state: LiveState) => void = () => {};
  const subscribe = (listener: (state: LiveState) => void) => {
    publish = listener;
    return () => {};
  };
  const { app } = await setup({ loop: { state: () => live, subscribe, tick: async () => {} } });
  app.addHook('preClose', async () => publish(live)); // runs after the streams were ended
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const response = await fetch(`${url}/api/events`);
  await app.close();
  assert.equal(await response.text(), `data: ${JSON.stringify(live)}\n\n`);
});

test('HEAD on the event stream is not a route', async () => {
  const { app } = await setup();
  assert.equal((await app.inject({ method: 'HEAD', url: '/api/events' })).statusCode, 404);
});

test('without a state of charge a simulation ignores the minimum battery level, as control does', async () => {
  const meter = { pvW: 0, gridW: 0, batteryW: 0, batterySoc: 0, at: NOW, noSoc: true };
  const floors: unknown[] = [];
  const { simulate } = await setup({
    loop: { state: () => ({ ...live, meter }), subscribe: () => () => {}, tick: async () => {} },
    simulate: (request) => (floors.push(request.settings?.batteryFloorSoc), result),
  });
  await simulate({ scenario: 'sunny', settings: { batteryFloorSoc: 40 } });
  assert.deepEqual(floors, [0]);
});

test('open event streams end when the password changes', async (t) => {
  const listeners = new Set<(state: LiveState) => void>();
  const publish = () => listeners.forEach((listener) => listener(live));
  const subscribe = (listener: (state: LiveState) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const { app } = await setup({ loop: { state: () => live, subscribe, tick: async () => publish() } });
  t.after(() => app.close());
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const response = await fetch(`${url}/api/events`);
  const reader = response.body!.getReader();
  await reader.read();
  const payload = { timezone: process.env.TZ, stationId: '', idTag: '', allowedHosts: [] };
  await app.inject({ method: 'PUT', url: '/api/system', payload });   // no password change: stays open
  assert.equal((await reader.read()).done, false);
  await app.inject({ method: 'PUT', url: '/api/system', payload: { ...payload, password: 'new' } });
  assert.equal((await reader.read()).done, true);
});
