import type { Settings, SunTimes, Weather } from './types.ts';

/** Calendar maths in the local time zone (the process `TZ` on the server). */

export function startOfDay(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}

/** Subtracts instead of setting the clock, so a repeated DST hour stays distinct. */
export function startOfHour(at: number): number {
  const date = new Date(at);
  return at - (date.getMinutes() * 60 + date.getSeconds()) * 1000 - date.getMilliseconds();
}

export function addDays(at: number, days: number): number {
  const date = new Date(at);
  return date.setDate(date.getDate() + days);
}

/** Local midnight that opens a range of `days` days ending today (1 = today). */
export function rangeStart(days: number, now: number): number {
  return addDays(startOfDay(now), 1 - days);
}

/**
 * The sun that is up at `at`, else the one that rises on the local day of `at`; the forecast may
 * be days old. With a time zone far from the location a day of sun runs past midnight.
 */
export function sunOn(weather: Weather | null, at: number): SunTimes | null {
  const day = startOfDay(at);
  const days = weather?.days ?? [];
  return days.find((sun) => at >= sun.sunrise && at < sun.sunset)
    ?? days.find((sun) => startOfDay(sun.sunrise) === day) ?? null;
}

/** Minutes after local midnight, by the clock. */
export function minuteOfDay(at: number): number {
  const date = new Date(at);
  return date.getHours() * 60 + date.getMinutes();
}

type GridWindow = Pick<Settings, 'gridWindowStartMin' | 'gridWindowEndMin'>;

/** Whether `at` falls inside the grid window `[start, end)`; it may run past midnight, and start == end is none. */
export function inGridWindow({ gridWindowStartMin: start, gridWindowEndMin: end }: GridWindow, at: number): boolean {
  const minute = minuteOfDay(at);
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}
