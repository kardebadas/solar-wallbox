/**
 * MET Norway Locationforecast: cloud cover and temperature only, so the radiation is estimated.
 * Terms (https://api.met.no/doc/TermsOfService): a User-Agent with a contact, at most 4 decimals,
 * and no repeat before `Expires` (service.ts does that for every provider).
 */
import type { Settings, WeatherHour } from '../../shared/types.ts';
import { array, number, object, time, type Forecast, type Provider } from './forecast.ts';
import { cosIncidence } from './sun.ts';

const URL_BASE = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const HALF_HOUR_MS = 1_800_000;
const RAD = Math.PI / 180;
const LOW_SUN = 0.087;   // 5 degrees: below it the direct beam is not scaled up any further
const GROUND_ALBEDO = 0.2;

/**
 * Clear-sky radiation (Haurwitz) dimmed by the cloud cover (Kasten and Czeplak), then moved
 * onto the panels: the direct part by the sun's angle, the diffuse and ground parts by the tilt.
 */
function radiation(site: Settings, at: number, cloudPct: number): { flat: number; panel: number } {
  const height = cosIncidence(site, at, 0, 0);
  if (height <= 0) return { flat: 0, panel: 0 };
  const cloud = cloudPct / 100;
  const flat = 1098 * height * Math.exp(-0.057 / height) * (1 - 0.75 * cloud ** 3.4);
  const diffuse = flat * (0.15 + 0.85 * cloud ** 2);
  const facing = Math.max(0, cosIncidence(site, at, site.panelTiltDeg, site.panelAzimuthDeg));
  const sky = (1 + Math.cos(site.panelTiltDeg * RAD)) / 2;
  const direct = ((flat - diffuse) / Math.max(height, LOW_SUN)) * facing;
  return { flat, panel: direct + diffuse * sky + flat * GROUND_ALBEDO * (1 - sky) };
}

/** One hourly entry; further ahead they are six hours apart and are left out. */
function parseHour(entry: Record<string, unknown>, site: Settings): WeatherHour & { panel: number } {
  const details = object(object(object(entry.data, 'data').instant, 'instant').details, 'details');
  const at = time(entry.time, 'time');
  const cloudPct = number(details.cloud_area_fraction, 'cloud cover');
  const { flat, panel } = radiation(site, at + HALF_HOUR_MS, cloudPct);
  return { at, cloudPct, radiationWm2: flat, temperatureC: number(details.air_temperature, 'temperature'), panel };
}

function parse(json: unknown, now: number, site: Settings): Forecast {
  const properties = object(object(json, 'answer').properties, 'properties');
  const hourly = array(properties.timeseries, 'timeseries')
    .map((entry) => object(entry, 'entry'))
    .filter((entry) => object(entry.data, 'data').next_1_hours !== undefined)
    .map((entry) => parseHour(entry, site));
  const current = hourly.findLast((hour) => hour.at <= now) ?? hourly[0];
  if (!current) throw new Error('weather: no hourly forecast');
  return {
    fetchedAt: now,
    temperatureC: current.temperatureC,
    cloudPct: current.cloudPct,
    hours: hourly.map(({ at, cloudPct, radiationWm2, temperatureC }) => ({ at, cloudPct, radiationWm2, temperatureC })),
    tiltedWm2: new Map(hourly.map((hour) => [hour.at, hour.panel])),
    pvW: new Map(),
  };
}

function request({ latitude, longitude, forecastContact }: Settings) {
  const contact = forecastContact.trim();
  if (!contact) throw new Error('MET Norway needs a contact: your email address or website');
  return {
    url: `${URL_BASE}?lat=${latitude.toFixed(4)}&lon=${longitude.toFixed(4)}`,
    headers: { 'user-agent': `solar-wallbox ${contact}` },
  };
}

export const metNorway: Provider = { request, parse };
