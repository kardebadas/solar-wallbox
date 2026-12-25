/** Where the sun is, computed here so that the night rule needs no forecast provider. */
import { addDays } from '../../shared/time.ts';
import type { Settings, SunTimes } from '../../shared/types.ts';

type Place = Pick<Settings, 'latitude' | 'longitude'>;

const DAY_MS = 86_400_000;
const SLIP_MS = 3_600_000;      // how far before midnight a sunrise of the short far-north nights may fall
const J2000 = Date.UTC(2000, 0, 1, 12);
const RAD = Math.PI / 180;
const HORIZON = -0.833 * RAD;   // refraction and the sun's radius: its upper edge is on the horizon

/** Solar noon nearest to `at` and the declination then (the NOAA sunrise equation, good to a minute or two). */
function solarDay(longitude: number, at: number): { noon: number; declination: number } {
  const meanNoon = Math.round((at - J2000) / DAY_MS + longitude / 360) - longitude / 360;   // days since J2000
  const anomaly = (357.5291 + 0.98560028 * meanNoon) * RAD;
  const centre = 1.9148 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly) + 0.0003 * Math.sin(3 * anomaly);
  const ecliptic = anomaly + (centre + 180 + 102.9372) * RAD;
  const noon = meanNoon + 0.0053 * Math.sin(anomaly) - 0.0069 * Math.sin(2 * ecliptic);
  return { noon: J2000 + noon * DAY_MS, declination: Math.asin(Math.sin(ecliptic) * Math.sin(23.4397 * RAD)) };
}

/**
 * Sunrise and sunset of the local day that starts at `day`. When the sun does not set they are
 * the start and end of the day; when it does not rise both are solar noon. A sunrise just before
 * midnight counts as midnight, so that it belongs to this day; an earlier one (a time zone far
 * from the location) stays on the day before.
 */
export function sunTimes({ latitude, longitude }: Place, day: number): SunTimes {
  const { noon, declination } = solarDay(longitude, day + DAY_MS / 2);
  const phi = latitude * RAD;
  const cosHour = (Math.sin(HORIZON) - Math.sin(phi) * Math.sin(declination)) / (Math.cos(phi) * Math.cos(declination));
  if (cosHour <= -1) return { sunrise: day, sunset: addDays(day, 1) };
  const half = (Math.acos(Math.min(cosHour, 1)) / (2 * Math.PI)) * DAY_MS;
  const rise = noon - half;
  const sunrise = rise < day && rise >= day - SLIP_MS ? day : rise;
  return { sunrise: Math.round(sunrise), sunset: Math.round(noon + half) };
}

/**
 * Cosine of the angle between the sun and a panel; a flat one (tilt 0) gives the sine of the
 * sun's height. Azimuth as in the settings: 0 = south, -90 = east. Negative = behind or below.
 */
export function cosIncidence({ latitude, longitude }: Place, at: number, tiltDeg: number, azimuthDeg: number): number {
  const { noon, declination: d } = solarDay(longitude, at);
  const hour = ((at - noon) / DAY_MS) * 2 * Math.PI;
  const [phi, tilt, azimuth] = [latitude * RAD, tiltDeg * RAD, azimuthDeg * RAD];
  const south = Math.cos(d) * Math.cos(hour) * Math.sin(phi) - Math.sin(d) * Math.cos(phi);
  const up = Math.sin(d) * Math.sin(phi) + Math.cos(d) * Math.cos(phi) * Math.cos(hour);
  const west = Math.cos(d) * Math.sin(hour);
  return up * Math.cos(tilt) + (south * Math.cos(azimuth) + west * Math.sin(azimuth)) * Math.sin(tilt);
}
