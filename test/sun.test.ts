import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cosIncidence, sunTimes } from '../src/server/weather/sun.ts';
import { sunOn } from '../src/shared/time.ts';
import type { Weather } from '../src/shared/types.ts';

process.env.TZ = 'Europe/London';

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const TROMSO = { latitude: 69.65, longitude: 18.96 };
const day = (month: number, date: number) => new Date(2026, month - 1, date).getTime();

/** Within two minutes of the published time (UTC). */
function near(at: number, month: number, date: number, hour: number, minute: number): void {
  const expected = Date.UTC(2026, month - 1, date, hour, minute);
  assert.ok(Math.abs(at - expected) <= 120_000, `${new Date(at).toISOString()} != ${new Date(expected).toISOString()}`);
}

test('sunrise and sunset agree with published values', () => {
  const winter = sunTimes(LONDON, day(12, 25));
  near(winter.sunrise, 12, 25, 8, 5);
  near(winter.sunset, 12, 25, 15, 57);
  const summer = sunTimes(LONDON, day(6, 21));    // 04:43 and 21:21 summer time
  near(summer.sunrise, 6, 21, 3, 43);
  near(summer.sunset, 6, 21, 20, 21);
});

test('polar day is the whole day and polar night has no daylight', () => {
  assert.deepEqual(sunTimes(TROMSO, day(6, 21)), { sunrise: day(6, 21), sunset: day(6, 22) });
  const night = sunTimes(TROMSO, day(12, 21));
  assert.equal(night.sunrise, night.sunset);
  assert.equal(new Date(night.sunrise).getDate(), 21);
});

test('a time zone far west of the location: the hours before midnight are not night', () => {
  const tokyo = { latitude: 35.68, longitude: 139.69 };   // the clock here is London's: the sun rises at 21:47
  const days = [-1, 0, 1].map((ahead) => sunTimes(tokyo, day(12, 25 + ahead)));
  near(days[1].sunrise, 12, 24, 21, 47);
  const sun = sunOn({ days } as unknown as Weather, Date.UTC(2026, 11, 25, 22, 30))!;
  near(sun.sunrise, 12, 25, 21, 48);
  near(sun.sunset, 12, 26, 7, 33);
});

test('the sun is south and up at noon, east in the morning, and down at night', () => {
  const at = (hour: number) => Date.UTC(2026, 11, 21, hour, 58);   // noon there is 11:58
  const height = cosIncidence(LONDON, at(11), 0, 0);
  assert.ok(Math.abs(height - Math.cos(((51.5074 + 23.44) * Math.PI) / 180)) < 0.005, String(height));
  assert.ok(cosIncidence(LONDON, at(11), 90, 0) > cosIncidence(LONDON, at(11), 90, -90));
  assert.ok(cosIncidence(LONDON, at(8), 90, -90) > cosIncidence(LONDON, at(8), 90, 90));
  assert.ok(cosIncidence(LONDON, at(23), 0, 0) < 0);
});
