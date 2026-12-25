import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadConfig } from '../src/server/config.ts';

const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

test('defaults, with empty variables counting as unset', () => {
  const config = loadConfig({ MQTT_URL: 'mqtt://broker:1883', UI_PASSWORD: '', STATION_ID: '', TZ: '' });
  assert.deepEqual([config.ocppPort, config.ocppPublicPort, config.httpPort], [8887, 8887, 7070]);
  assert.deepEqual(config.seeds.system,
    { timezone: zone, stationId: '', idTag: 'solar-wallbox', allowedHosts: [], password: '' });
  assert.equal(config.seeds.source.statusTopic, 'solar/status');
  assert.deepEqual(config.seeds.settings, {});
});

test('no environment at all is a working start', () => {
  const config = loadConfig({});
  assert.equal(config.demo, false);
  assert.equal(config.seeds.source.type, 'none');
});

test('the environment of an installation becomes its first settings', () => {
  const { seeds, ocppPublicPort } = loadConfig({
    TZ: 'Europe/London', MQTT_URL: 'mqtt://broker:1883', MQTT_PREFIX: 'house', STATION_ID: 'BOX1', ID_TAG: 'me',
    LATITUDE: '40.5', ALLOWED_HOSTS: ' A.example.org, b,', UI_PASSWORD: ' secret ', OCPP_PUBLIC_PORT: '9000',
  });
  assert.deepEqual(seeds.system, {
    timezone: 'Europe/London', stationId: 'BOX1', idTag: 'me', allowedHosts: ['a.example.org', 'b'], password: ' secret ',
  });
  assert.deepEqual([seeds.source.type, seeds.source.url], ['mqtt', 'mqtt://broker:1883']);
  assert.deepEqual(seeds.source.metrics.pvW, { topic: 'house/pv_power', path: '', scale: 1, invert: false });
  assert.deepEqual(seeds.settings, { latitude: 40.5, longitude: 0 });
  assert.equal(ocppPublicPort, 9000);
});

test('a password in MQTT_URL is kept apart from the address', () => {
  const { source } = loadConfig({ MQTT_URL: 'mqtt://meter:p%40ss:word@broker.lan:1883' }).seeds;
  assert.deepEqual([source.url, source.username, source.password], ['mqtt://broker.lan:1883', 'meter', 'p@ss:word']);
});

test('bad values stop the start-up', () => {
  const bad = [
    { MQTT_URL: 'http://broker' }, { OCPP_PORT: '0' }, { HTTP_PORT: '80.5' },
    { LATITUDE: '200' }, { LONGITUDE: 'east' }, { ID_TAG: 'x'.repeat(21) },
  ];
  for (const env of bad) assert.throws(() => loadConfig(env), Error, JSON.stringify(env));
});

test('Docker Compose names no time zone of its own: Settings offers the browser’s', () => {
  assert.match(readFileSync('docker-compose.yml', 'utf8'), /^\s*TZ: \$\{TZ:-\}$/m);
});
