/** What every forecast provider gives, and how its untrusted answer is read. */
import type { Settings, WeatherHour } from '../../shared/types.ts';

export interface Forecast {
  fetchedAt: number;
  temperatureC: number | null;      // null when the provider has none, like the one below
  cloudPct: number | null;
  hours: WeatherHour[];
  tiltedWm2: Map<number, number>;   // radiation on the panels by hour start
  pvW: Map<number, number>;         // panel power by hour start, from a provider that says it
}

export interface ForecastRequest { url: string; headers?: Record<string, string>; }

export interface Provider {
  /** Throws when a setting the provider needs is missing. */
  request(site: Settings): ForecastRequest;
  parse(json: unknown, now: number, site: Settings): Forecast;
}

export function number(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`weather: ${what} is not a number`);
  return value;
}

export function object(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new Error(`weather: ${what} is missing`);
  return value as Record<string, unknown>;
}

export function array(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`weather: ${what} is not a list`);
  return value;
}

/** An ISO 8601 time as epoch ms. */
export function time(value: unknown, what: string): number {
  return number(typeof value === 'string' ? Date.parse(value) : null, what);
}
