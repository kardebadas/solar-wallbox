/** Forecast.Solar (public plan, 12 requests an hour): panel power for today and tomorrow. */
import { addDays, startOfDay, startOfHour } from '../../shared/time.ts';
import type { Settings } from '../../shared/types.ts';
import { number, object, time, type Forecast, type Provider } from './forecast.ts';

const URL_BASE = 'https://api.forecast.solar/estimate';
const HOUR_MS = 3_600_000;

/**
 * Each value is the energy of the period ending at its time, so an hour's Wh are its average W.
 * The answer leaves the night out: every other hour of its days is 0.
 */
function parsePower(periods: Record<string, unknown>): Map<number, number> {
  const wh = new Map<number, number>();
  const ends = Object.entries(periods).map(([end, value]) => {
    const at = time(end, 'period');
    const hour = startOfHour(at - 1);
    wh.set(hour, (wh.get(hour) ?? 0) + number(value, 'energy'));
    return at;
  });
  if (ends.length === 0) throw new Error('weather: no forecast periods');
  const power = new Map<number, number>();
  const end = addDays(startOfDay(Math.max(...ends)), 1);
  for (let at = startOfDay(Math.min(...ends)); at < end; at += HOUR_MS) power.set(at, wh.get(at) ?? 0);
  return power;
}

function parse(json: unknown, fetchedAt: number): Forecast {
  const result = object(object(json, 'answer').result, 'result');
  const pvW = parsePower(object(result.watt_hours_period, 'watt_hours_period'));
  return { fetchedAt, temperatureC: null, cloudPct: null, hours: [], tiltedWm2: new Map(), pvW };
}

function request({ latitude, longitude, panelTiltDeg, panelAzimuthDeg, pvPeakKw }: Settings) {
  if (pvPeakKw <= 0) throw new Error('Forecast.Solar needs the panel peak power: set it under Solar panels');
  const plane = [latitude.toFixed(4), longitude.toFixed(4), Math.round(panelTiltDeg), Math.round(panelAzimuthDeg), pvPeakKw];
  return { url: `${URL_BASE}/${plane.join('/')}?time=iso8601` };
}

export const forecastSolar: Provider = { request, parse };
