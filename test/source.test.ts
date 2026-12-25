import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Meters, StoredSource } from '../src/server/contracts.ts';
import { receive } from '../src/server/meters/mqtt.ts';
import { feedMeters, startSources, type SourceOptions } from '../src/server/meters/source.ts';
import { defaultSource, mappedMetrics, resolveSource } from '../src/server/meters/sourceRules.ts';
import { readValue, toReading, valueAt } from '../src/server/meters/values.ts';
import type { MetricSource, SourceInput } from '../src/shared/source.ts';
import { memoryStore } from './support.ts';

const none = defaultSource(null, 'solar');
const map = (path: string, more: Partial<MetricSource> = {}): MetricSource =>
  ({ topic: '', path, scale: 1, invert: false, ...more });
const unmapped = map('');

/** An inverter that answers in kW, export positive, and has no battery. */
const httpInput = (url: string, more: Partial<SourceInput> = {}): SourceInput => ({
  type: 'http', url, username: '', pollSeconds: 2, statusTopic: '',
  metrics: {
    pvW: map('site.pv', { scale: 1000 }), gridW: map('meters.0.export', { scale: 1000, invert: true }),
    batteryW: unmapped, batterySoc: unmapped,
  },
  ...more,
});
const answer = { site: { pv: 3.2 }, meters: [{ export: '0.5' }] };

async function listen(t: TestContext, server: Server): Promise<number> {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => void server.close());
  return (server.address() as AddressInfo).port;
}

async function httpServer(t: TestContext, handle: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handle);
  t.after(() => server.closeAllConnections());
  return `http://127.0.0.1:${await listen(t, server)}/data`;
}

const json = (t: TestContext, body: unknown, seen: (string | undefined)[] = []) =>
  httpServer(t, (request, response) => {
    seen.push(request.headers.authorization);
    response.end(JSON.stringify(body));
  });

const sources = (options: Partial<SourceOptions> = {}) =>
  startSources({ store: memoryStore(), seed: none, testMs: 500, ...options });

async function reading(meters: Pick<Meters, 'read'>) {
  for (let i = 0; i < 400; i += 1) {
    const value = meters.read();
    if (value) return value;
    await sleep(5);
  }
  throw new Error('no reading');
}

test('values are found by dot path, scaled and given our signs', () => {
  assert.equal(valueAt({ Body: { Data: { P_PV: 7 } } }, 'Body.Data.P_PV'), 7);
  assert.equal(valueAt({ meters: [{ power: 5 }] }, 'meters.0.power'), 5);
  for (const path of ['meters.1.power', 'meters.0.power.more', 'constructor', 'meters.0.toString']) {
    assert.equal(valueAt({ meters: [{ power: 5 }] }, path), undefined, path);
  }
  assert.equal(readValue('gridW', '1.5', map('', { scale: 1000, invert: true })), -1500);
  assert.equal(readValue('batteryW', 0, map('', { invert: true })), 0);   // not -0
  assert.equal(readValue('pvW', 500, map('', { invert: true })), 0);
  assert.equal(readValue('batterySoc', 0.55, map('', { scale: 100 })), 55.00000000000001);
  assert.equal(readValue('batterySoc', 101, map('')), null);
  for (const bad of ['', ' ', 'x', null, true, {}, undefined, Infinity]) {
    assert.equal(readValue('gridW', bad, map('')), null, String(bad));
  }
});

test('without a battery its values read 0; a mapped one is waited for', () => {
  const known = { pvW: { value: 100, at: 5 }, gridW: { value: -1, at: 3 } };
  assert.deepEqual(toReading(known, ['pvW', 'gridW']),
    { pvW: 100, gridW: -1, batteryW: 0, batterySoc: 0, at: 3, noSoc: true });
  assert.equal(toReading(known, ['pvW', 'gridW', 'batterySoc']), null);
  assert.equal(toReading({}, []), null);
  assert.deepEqual(mappedMetrics(httpInput('')), ['pvW', 'gridW']);
  assert.deepEqual(mappedMetrics(none), []);
});

test('several MQTT values can come from one JSON payload', () => {
  const config = defaultSource('mqtt://broker.lan', 'solar');
  const metric = (path: string) => ({ topic: 'inverter', path, scale: 1, invert: false });
  config.metrics = { ...config.metrics, pvW: metric('pv'), gridW: metric('grid.w') };
  const feed = (payload: string, known = {}, topic = 'inverter', retained = false) =>
    receive(known, { topic, payload, retained, at: 1 }, config);
  const known = feed('{"pv":10,"grid":{"w":-5}}');
  assert.deepEqual(known, { pvW: { value: 10, at: 1 }, gridW: { value: -5, at: 1 } });
  assert.deepEqual(feed('not json', known), known);
  assert.deepEqual(feed('{"pv":11}', known, 'inverter', true), known);
  assert.deepEqual(feed('offline', known, 'solar/status', true), known);
  assert.deepEqual(feed('offline', known, 'solar/status'), {});
});

test('a source is checked, and a stored password stays with its server and login', () => {
  const current: StoredSource = { ...httpInput('http://inverter.lan/data', { username: 'me' }), password: 'secret' };
  const input = httpInput('http://inverter.lan/data', { username: 'me' });
  assert.equal(resolveSource(input, current).password, 'secret');
  assert.equal(resolveSource({ ...input, password: '' }, current).password, '');
  assert.equal(resolveSource({ ...input, password: 'new' }, current).password, 'new');
  for (const other of [{ url: 'http://elsewhere.lan/data' }, { username: 'you' }, { type: 'none' as const }]) {
    assert.equal(resolveSource({ ...input, ...other }, current).password, '', JSON.stringify(other));
  }
  const mqtt = defaultSource('mqtt://broker.lan', 'solar');
  const bad: SourceInput[] = [
    { ...input, url: 'ftp://inverter.lan' }, { ...input, url: 'http://me:pw@inverter.lan' }, { ...input, url: 'no' },
    { ...input, metrics: { ...input.metrics, gridW: unmapped } },
    { ...input, username: '', password: 'two\nlines' },
    { ...mqtt, url: 'http://broker.lan' }, { ...mqtt, password: 'alone' },
    { ...mqtt, statusTopic: 'solar/#' },
    { ...mqtt, metrics: { ...mqtt.metrics, pvW: unmapped } },
  ];
  for (const one of bad) assert.throws(() => resolveSource(one, none), { statusCode: 400 }, JSON.stringify(one));
});

test('HTTP readings come from the polled JSON, with the right login', async (t) => {
  const seen: (string | undefined)[] = [];
  const url = await json(t, answer, seen);
  for (const login of [{}, { username: 'me', password: 'pw' }, { password: 'token' }]) {
    const meters = feedMeters({ ...httpInput(url), password: '', ...login });
    const { at, ...values } = await reading(meters);
    assert.deepEqual(values, { pvW: 3200, gridW: -500, batteryW: 0, batterySoc: 0, noSoc: true });
    assert.ok(Date.now() - at < 5000);
    await meters.close();
  }
  assert.deepEqual(seen, [undefined, `Basic ${Buffer.from('me:pw').toString('base64')}`, 'Bearer token']);
});

test('a failing HTTP source gives no reading and says why, without quoting the answer', async (t) => {
  t.mock.method(console, 'error', () => {});
  const replies: Record<string, (response: ServerResponse) => void> = {
    'HTTP 500': (response) => response.writeHead(500).end('secret page'),
    'the answer is not JSON': (response) => response.end('<html>secret page</html>'),
    'the answer is over 1 MB': (response) => response.end(`"${'x'.repeat(1_100_000)}"`),
    'unexpected redirect': (response) => response.writeHead(302, { location: '/elsewhere' }).end(),
    'No value received for pvW, gridW': (response) => response.end('{}'),
  };
  const url = await httpServer(t, (request, response) => replies[decodeURIComponent(request.url!.split('?')[1])](response));
  const source = sources();
  for (const message of Object.keys(replies)) {
    const result = await source.test(httpInput(`${url}?${encodeURIComponent(message)}`));
    assert.equal(result.error, message);
    assert.deepEqual(result.values, { pvW: null, gridW: null, batteryW: null, batterySoc: null });
  }
  const nobody = createServer();
  await once(nobody.listen(0, '127.0.0.1'), 'listening');
  const closed = `http://127.0.0.1:${(nobody.address() as AddressInfo).port}/data`;
  nobody.close();
  const refused = await source.test(httpInput(closed));
  assert.match(refused.error!, /ECONNREFUSED/);
  const meters = feedMeters({ ...httpInput(closed), password: '' });
  await sleep(50);
  assert.equal(meters.read(), null);
  await meters.close();
});

/** Just enough MQTT: CONNACK for the right login, then QoS 0 publishes, the first of them retained. */
async function broker(t: TestContext, messages: [string, string][], logins: string[] = []): Promise<string> {
  const packet = ([topic, payload]: [string, string], i: number) => {
    const body = Buffer.from(`\0${String.fromCharCode(topic.length)}${topic}${payload}`);
    return Buffer.concat([Buffer.from([i === 0 ? 0x31 : 0x30, body.length]), body]);
  };
  const sockets: Socket[] = [];
  const server = createTcpServer((socket) => {
    sockets.push(socket);
    socket.once('data', (connect) => {
      logins.push(connect.toString('latin1'));
      socket.write(Buffer.from([0x20, 2, 0, 0]));
      socket.write(Buffer.concat(messages.map(packet)));
    });
  });
  t.after(() => sockets.forEach((socket) => socket.destroy()));
  return `mqtt://127.0.0.1:${await listen(t, server)}`;
}

test('the MQTT test reads live values only, with the login, and reports what is missing', async (t) => {
  const logins: string[] = [];
  const url = await broker(t, [['solar/battery_soc', '40'], ['solar/pv_power', '900'], ['solar/grid_power', '20']], logins);
  const input = { ...defaultSource(url, 'solar'), username: 'meter', password: 'pw' };
  const result = await sources().test(input);
  assert.deepEqual(result.values, { pvW: 900, gridW: 20, batteryW: null, batterySoc: null });
  assert.equal(result.error, 'No value received for batteryW, batterySoc');
  assert.match(logins[0], /meter.*pw/s);
});

test('the source is switched while running, and only the new one is read', async (t) => {
  const mqttUrl = await broker(t, [['x', ''], ['solar/pv_power', '900'], ['solar/grid_power', '20'],
    ['solar/battery_power', '-10'], ['solar/battery_soc', '40']]);
  const httpUrl = await json(t, answer);
  const store = memoryStore();
  const source = startSources({ store, seed: defaultSource(mqttUrl, 'solar') });
  t.after(() => source.close());
  assert.equal((await reading(source)).pvW, 900);
  const view = source.apply({ ...httpInput(httpUrl), password: 'token' });
  assert.equal(view.hasPassword, true);
  assert.ok(!('password' in view));
  assert.equal(source.read(), null);   // nothing carried over from the old source
  assert.equal((await reading(source)).pvW, 3200);
  assert.equal(store.readConfig<StoredSource>('source')?.password, 'token');
  source.apply(none);
  assert.equal(source.read(), null);
  assert.deepEqual(source.view(), { ...source.view(), type: 'none', hasPassword: false });
});

test('a refused change leaves the running source alone', async (t) => {
  const url = await json(t, answer);
  const source = sources({ seed: { ...httpInput(url), password: '' } });
  t.after(() => source.close());
  await reading(source);
  assert.throws(() => source.apply(httpInput('ftp://nowhere')), { statusCode: 400 });
  assert.equal(source.read()?.pvW, 3200);
});

test('the environment seeds the source once; after that the stored one counts', () => {
  const store = memoryStore();
  const seed = defaultSource(null, 'first');
  assert.equal(startSources({ store, seed }).view().statusTopic, 'first/status');
  assert.equal(startSources({ store, seed: defaultSource(null, 'second') }).view().statusTopic, 'first/status');
});

test('an unreadable or unusable stored source does not stop the start-up', async (t) => {
  const error = t.mock.method(console, 'error', () => {});
  const unreadable = { readConfig: () => JSON.parse('{"password":"hunter2"'), writeConfig: () => {} };
  assert.equal(startSources({ store: unreadable, seed: none }).read(), null);
  const source = sources({ seed: { ...defaultSource('mqtt://broker.lan', 'solar'), url: 'broker.lan' } });
  assert.equal(source.read(), null);
  await source.close();
  assert.ok(error.mock.calls.length >= 2);
  assert.ok(!error.mock.calls.some((call) => String(call.arguments).includes('hunter2')));
});

test('demo mode keeps its own meters, whatever is saved', async () => {
  const demo: Meters = { read: () => ({ pvW: 1, gridW: 2, batteryW: 3, batterySoc: 4, at: 5 }), close: async () => {} };
  const source = sources({ demo });
  assert.equal(source.apply(httpInput('http://inverter.lan')).type, 'http');
  assert.equal(source.read()?.pvW, 1);
});
