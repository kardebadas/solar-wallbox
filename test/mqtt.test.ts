import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Known } from '../src/server/contracts.ts';
import { receive, type MeterMessage } from '../src/server/meters/mqtt.ts';
import { feedMeters } from '../src/server/meters/source.ts';
import { defaultSource } from '../src/server/meters/sourceRules.ts';
import { toReading as read } from '../src/server/meters/values.ts';
import { METRICS } from '../src/shared/source.ts';

const all: [string, string][] = [['pv_power', '3000'], ['grid_power', '-5'], ['battery_power', '-1200'], ['battery_soc', '55']];

/** What an installation with only `MQTT_URL` set gets. */
const config = defaultSource('mqtt://broker.lan:1883', 'solar');
const toReading = (known: Known) => read(known, METRICS);
const message = (name: string, payload: string, at = 1000, retained = false): MeterMessage =>
  ({ topic: `solar/${name}`, payload, retained, at });

function feed(messages: [string, string][], known: Known = {}, retained = false): Known {
  return messages.reduce((state, [name, payload]) => receive(state, message(name, payload, 1000, retained), config), known);
}

test('a reading needs all four values', () => {
  assert.equal(toReading(feed(all.slice(0, 3))), null);
  assert.deepEqual(toReading(feed(all)), { pvW: 3000, gridW: -5, batteryW: -1200, batterySoc: 55, at: 1000 });
});

test('the reading is as old as its oldest value', () => {
  const later = receive(feed(all), message('pv_power', '10', 9000), config);
  assert.equal(toReading(later)?.at, 1000);
});

/** Just enough MQTT: CONNACK, then QoS 0 publishes of all four values. */
function publish([name, payload]: [string, string]): Buffer {
  const topic = `solar/${name}`;
  const body = Buffer.from(`\0${String.fromCharCode(topic.length)}${topic}${payload}`);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

test('a closed MQTT connection drops all values', async (t) => {
  t.mock.method(console, 'error', () => {});
  const sockets: Socket[] = [];
  const broker = createServer((socket) => {
    socket.once('data', () => {
      if (sockets.push(socket) === 1) socket.write(Buffer.concat([Buffer.from([0x20, 2, 0, 0]), ...all.map(publish)]));
    });
  });
  await once(broker.listen(0), 'listening');
  const { port } = broker.address() as AddressInfo;
  const meters = feedMeters(defaultSource(`mqtt://127.0.0.1:${port}`, 'solar'));
  t.after(async () => {
    await meters.close();
    sockets.forEach((socket) => socket.destroy());
    broker.close();
  });
  while (!meters.read()) await sleep(5);
  assert.equal(meters.read()?.pvW, 3000);
  sockets[0].destroy();
  while (meters.read()) await sleep(5);
});

test('retained, non-numeric, out of range and unknown messages are ignored', () => {
  assert.equal(toReading(feed(all, {}, true)), null);
  const known = feed(all);
  assert.deepEqual(feed([['pv_power', ''], ['grid_power', 'nan'], ['battery_soc', '101'], ['toString', '1']], known), known);
});

test('offline drops the reading until all values arrive again', () => {
  const offline = feed([['status', 'offline']], feed(all));
  assert.equal(toReading(offline), null);
  assert.equal(toReading(feed([['status', 'online'], all[0]], offline)), null);
  assert.ok(toReading(feed(all, offline)));
});

test('a slightly negative PV reading at night is clamped to zero', () => {
  const reading = toReading(feed([['pv_power', '-2'], ['grid_power', '-2'], ...all.slice(2)]));
  assert.equal(reading?.pvW, 0);
  assert.equal(reading?.gridW, -2);
});
