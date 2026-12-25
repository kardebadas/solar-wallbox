import type { Settings, WeatherHour } from '../../shared/types.ts';
import { array, number, object, type Forecast, type Provider } from './forecast.ts';

const URL_BASE = 'https://api.open-meteo.com/v1/forecast';
const HOUR_MS = 3_600_000;

function parseHours(hourly: Record<string, unknown>): WeatherHour[] {
  const cloud = array(hourly.cloud_cover, 'hourly.cloud_cover');
  const radiation = array(hourly.shortwave_radiation, 'hourly.shortwave_radiation');
  const temperature = array(hourly.temperature_2m, 'hourly.temperature_2m');
  return array(hourly.time, 'hourly.time').map((time, i) => ({
    at: number(time, 'hour') * 1000,
    cloudPct: number(cloud[i], 'cloud cover'),
    radiationWm2: number(radiation[i], 'radiation'),
    temperatureC: number(temperature[i], 'temperature'),
  }));
}

/** Open-Meteo dates an hour's average radiation at the end of that hour. */
function parseTilted(hourly: Record<string, unknown>): Map<number, number> {
  const values = array(hourly.global_tilted_irradiance, 'hourly.global_tilted_irradiance');
  return new Map(array(hourly.time, 'hourly.time').flatMap((time, i): [number, number][] => {
    if (values[i] === null) return [];
    return [[number(time, 'hour') * 1000 - HOUR_MS, number(values[i], 'tilted radiation')]];
  }));
}

function parse(json: unknown, fetchedAt: number): Forecast {
  const body = object(json, 'answer');
  const current = object(body.current, 'current');
  const hourly = object(body.hourly, 'hourly');
  return {
    fetchedAt,
    temperatureC: number(current.temperature_2m, 'temperature'),
    cloudPct: number(current.cloud_cover, 'cloud cover'),
    hours: parseHours(hourly),
    tiltedWm2: parseTilted(hourly),
    pvW: new Map(),
  };
}

function request({ latitude, longitude, panelTiltDeg, panelAzimuthDeg }: Settings) {
  const query = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    hourly: 'cloud_cover,shortwave_radiation,temperature_2m,global_tilted_irradiance',
    tilt: String(panelTiltDeg),
    azimuth: String(panelAzimuthDeg),
    current: 'temperature_2m,cloud_cover',
    timeformat: 'unixtime',
    timezone: 'auto',
    forecast_days: '3',
  });
  return { url: `${URL_BASE}?${query}` };
}

export const openMeteo: Provider = { request, parse };
