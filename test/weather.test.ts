/** Every answer here is a trimmed recording or the documented shape; nothing is asked live. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import { forecastSolar } from '../src/server/weather/forecastSolar.ts';
import { metNorway } from '../src/server/weather/metNorway.ts';
import { openMeteo } from '../src/server/weather/openMeteo.ts';
import { startWeather } from '../src/server/weather/service.ts';
import { sunOn } from '../src/shared/time.ts';
import type { Settings } from '../src/shared/types.ts';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 25, 12, 30);
const SITE: Settings = {
  ...DEFAULT_SETTINGS, latitude: 40, longitude: 10, panelTiltDeg: 35, panelAzimuthDeg: -90, pvPeakKw: 6,
};
const MET: Settings = { ...SITE, forecastProvider: 'met-norway', forecastContact: 'https://example.org' };
const SOLAR: Settings = { ...SITE, forecastProvider: 'forecast-solar' };

const noon = Date.UTC(2026, 11, 25, 12) / 1000;
const meteoAnswer = {
  current: { temperature_2m: 14.5, cloud_cover: 40 },
  hourly: {
    time: [noon, noon + 3600], cloud_cover: [10, 20], shortwave_radiation: [200, 300],
    temperature_2m: [13, 14], global_tilted_irradiance: [250, null],
  },
};

const metEntry = (time: string, cloud: number, temperature: number, hourly = true) => ({
  time,
  data: {
    instant: { details: { air_temperature: temperature, cloud_area_fraction: cloud } },
    ...(hourly ? { next_1_hours: { summary: {}, details: {} } } : { next_6_hours: { summary: {}, details: {} } }),
  },
});
const metAnswer = {
  type: 'Feature',
  properties: {
    timeseries: [
      metEntry('2026-12-25T12:00:00Z', 0, 15), metEntry('2026-12-25T13:00:00Z', 100, 16),
      metEntry('2026-12-25T23:00:00Z', 0, 9), metEntry('2026-12-28T00:00:00Z', 50, 8, false),
    ],
  },
};

const solarAnswer = {
  result: {
    watt_hours_period: {
      '2026-12-25T07:20:00+00:00': 0, '2026-12-25T08:00:00+00:00': 40, '2026-12-25T09:00:00+00:00': 500,
      '2026-12-25T15:00:00+00:00': 100, '2026-12-25T15:25:00+00:00': 5, '2026-12-26T09:00:00+00:00': 700,
    },
  },
  message: { code: 0, type: 'success', text: '' },
};

/** A clock under control, the answers to come, and what was asked. */
function setup(t: TestContext, settings: Partial<Settings> = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  t.mock.method(console, 'warn', () => {});
  const site = { ...SITE, ...settings };
  const reply = { status: 200, body: meteoAnswer as unknown, headers: {} as Record<string, string> };
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(reply.status === 304 ? null : JSON.stringify(reply.body), reply));
  const weather = startWeather(() => site);
  t.after(() => weather.close());
  const later = async (ms: number) => {
    t.mock.timers.tick(ms);
    await weather.refresh();
  };
  const asked = (i: number) => {
    const [url, init] = fetch.mock.calls[i].arguments as unknown as [string, { headers: Headers }];
    return { url: new URL(url), headers: init.headers };
  };
  return { site, reply, fetch, weather, later, asked };
}

test('Open-Meteo: the panels as mounted, and an hour dated at its end', async (t) => {
  const { weather, asked } = setup(t);
  await weather.refresh();
  const { url } = asked(0);
  assert.deepEqual([url.searchParams.get('tilt'), url.searchParams.get('azimuth')], ['35', '-90']);
  assert.deepEqual([...weather.tiltedWm2()], [[(noon - 3600) * 1000, 250]]);
  const now = weather.current()!;
  assert.deepEqual(now.hours[0], { at: noon * 1000, cloudPct: 10, radiationWm2: 200, temperatureC: 13 });
  assert.deepEqual([now.provider, now.temperatureC, now.cloudPct, now.fetchedAt], ['open-meteo', 14.5, 40, NOW]);
  assert.equal(now.days.length, 4);
  assert.equal(new Date(now.days[1].sunrise).getDate(), new Date(NOW).getDate());
});

test('a time zone far east of the location: yesterday’s sun is still up after midnight', async (t) => {
  const zone = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo';
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
  const { weather, later } = setup(t, { latitude: 51.5, longitude: -0.1 });
  await later(3 * HOUR);   // 00:30 on the 26th in Tokyo, 15:30 on the 25th in London
  const sun = sunOn(weather.current(), Date.now())!;
  assert.ok(sun.sunrise < Date.now() && Date.now() < sun.sunset, new Date(sun.sunset).toISOString());
  assert.equal(new Date(sun.sunrise).getDate(), 25);
});

test('a malformed answer is refused', () => {
  assert.throws(() => openMeteo.parse({ ...meteoAnswer, current: undefined }, 1, SITE), /current is missing/);
  assert.throws(() => metNorway.parse({ properties: { timeseries: [] } }, 1, MET), /no hourly forecast/);
  assert.throws(() => metNorway.parse({ properties: { timeseries: [metEntry('soon', 0, 1)] } }, 1, MET), /time/);
  assert.throws(() => forecastSolar.parse({ result: { watt_hours_period: {} } }, 1, SOLAR), /no forecast periods/);
  assert.throws(() => forecastSolar.parse({ result: 'no' }, 1, SOLAR), /result is missing/);
});

test('MET Norway: hourly entries, with radiation estimated from the sun and the clouds', () => {
  const forecast = metNorway.parse(metAnswer, NOW, MET);
  const [clear, overcast, night] = forecast.hours;
  assert.equal(forecast.hours.length, 3);
  assert.deepEqual([forecast.temperatureC, forecast.cloudPct], [15, 0]);
  assert.ok(clear.radiationWm2 > 300 && clear.radiationWm2 < 500, String(clear.radiationWm2));
  assert.ok(overcast.radiationWm2 > 0 && overcast.radiationWm2 < 0.3 * clear.radiationWm2);
  assert.equal(night.radiationWm2, 0);
  assert.equal(forecast.tiltedWm2.get(night.at), 0);
  const south = metNorway.parse(metAnswer, NOW, { ...MET, panelAzimuthDeg: 0 }).tiltedWm2.get(clear.at)!;
  assert.ok(south > clear.radiationWm2, 'a tilted south panel gets more than flat ground in winter');
});

test('MET Norway: a contact, 4 decimals, and no contact to anyone else', () => {
  const { url, headers } = metNorway.request({ ...MET, latitude: 40.012345, longitude: 10 });
  assert.match(url, /lat=40\.0123&lon=10\.0000$/);
  assert.equal(headers!['user-agent'], 'solar-wallbox https://example.org');
  assert.throws(() => metNorway.request({ ...MET, forecastContact: ' ' }), /contact/);
  for (const provider of [openMeteo, forecastSolar]) {
    assert.ok(!JSON.stringify(provider.request(MET)).includes('example.org'));
  }
});

test('MET Norway: nothing is asked before Expires, then only what changed', async (t) => {
  const { reply, fetch, weather, later, asked } = setup(t, MET);
  reply.body = metAnswer;
  reply.headers = { expires: new Date(NOW + 2 * HOUR).toUTCString(), 'last-modified': 'Fri, 25 Dec 2026 12:00:00 GMT' };
  await weather.refresh();
  await later(2 * HOUR - 1000);
  assert.equal(fetch.mock.callCount(), 1);
  reply.status = 304;
  reply.headers = {};
  await later(2000);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(asked(1).headers.get('if-modified-since'), 'Fri, 25 Dec 2026 12:00:00 GMT');
  assert.equal(weather.current()!.fetchedAt, NOW + 2 * HOUR + 1000);
  assert.equal(weather.current()!.hours.length, 3);
  assert.equal(weather.status().error, null);
});

test('MET Norway: new panel angles count at once, from the answer already there', async (t) => {
  const { site, reply, fetch, weather, later } = setup(t, MET);
  reply.body = metAnswer;
  await weather.refresh();
  const before = [...weather.tiltedWm2().values()];
  Object.assign(site, { panelAzimuthDeg: 90, panelTiltDeg: 60 });
  await later(HOUR / 2);
  assert.notDeepEqual([...weather.tiltedWm2().values()], before);
  assert.deepEqual([fetch.mock.callCount(), weather.current()!.fetchedAt], [1, NOW]);
});

test('what was said earlier about today stays when a provider starts at the current hour', async (t) => {
  const { reply, weather, later } = setup(t, MET);
  reply.body = metAnswer;
  await weather.refresh();
  reply.body = { properties: { timeseries: [metEntry('2026-12-25T14:00:00Z', 0, 15)] } };
  await later(2 * HOUR);
  assert.ok(weather.tiltedWm2().has(Date.UTC(2026, 11, 25, 12)));
  assert.ok(weather.tiltedWm2().has(Date.UTC(2026, 11, 25, 14)));
});

test('Forecast.Solar: Wh per period become hourly power, and the night is zero', async (t) => {
  const { reply, weather, asked } = setup(t, SOLAR);
  reply.body = solarAnswer;
  await weather.refresh();
  assert.equal(asked(0).url.pathname, '/estimate/40.0000/10.0000/35/-90/6');
  const power = weather.pvW();
  const at = (date: number, hour: number) => power.get(new Date(2026, 11, date, hour).getTime());
  const local = (utc: number) => new Date(Date.UTC(2026, 11, 25, utc)).getHours();
  assert.deepEqual([at(25, local(7)), at(25, local(8)), at(25, local(15)), at(26, local(8))], [40, 500, 5, 700]);
  assert.deepEqual([at(25, 0), at(26, 23)], [0, 0]);
  assert.equal(power.size, 48);
  const now = weather.current()!;
  assert.deepEqual([now.temperatureC, now.cloudPct, now.hours], [null, null, []]);
});

test('a failing provider keeps the last forecast, says why, and is left alone for 10 minutes', async (t) => {
  const { reply, fetch, weather, later } = setup(t, SOLAR);
  reply.body = solarAnswer;
  await weather.refresh();
  reply.status = 422;
  reply.body = { message: { code: 601, type: 'error', text: 'No PVGIS database available' } };
  await later(HOUR);
  assert.equal(weather.status().error, 'HTTP 422: No PVGIS database available');
  assert.equal(weather.status().fetchedAt, NOW);
  assert.equal(weather.pvW().size, 48);
  await later(600_000 - 1000);
  assert.equal(fetch.mock.callCount(), 2);
  await later(2000);
  assert.equal(fetch.mock.callCount(), 3);
});

test('another provider drops the old forecast, and going back asks nothing new', async (t) => {
  const { site, reply, fetch, weather } = setup(t);
  await weather.refresh();
  Object.assign(site, { forecastProvider: 'forecast-solar', pvPeakKw: 0 });
  await weather.refresh();
  assert.match(weather.status().error!, /panel peak power/);
  assert.deepEqual([weather.status().fetchedAt, weather.tiltedWm2().size], [null, 0]);
  assert.equal(weather.current()!.days.length, 4);
  site.pvPeakKw = 6;
  reply.body = solarAnswer;
  await weather.refresh();
  site.forecastProvider = 'open-meteo';
  await weather.refresh();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(weather.tiltedWm2().size, 1);
  assert.equal(weather.pvW().size, 0);
});

test('sun times without any forecast; nothing at all while the location is not set', async (t) => {
  const { site, reply, fetch, weather, later } = setup(t);
  reply.status = 500;
  await tick();
  await later(600_000);
  assert.equal(weather.current()!.fetchedAt, null);
  assert.equal(weather.current()!.days.length, 4);
  const calls = fetch.mock.callCount();
  Object.assign(site, { latitude: 0, longitude: 0 });
  await later(HOUR);
  assert.equal(fetch.mock.callCount(), calls);
  assert.equal(weather.current(), null);
  assert.equal(weather.status().error, 'set your location first');
});
