import type { Settings } from '../../../shared/types.ts';
import { parseClock } from '../../format.ts';

/** The grid window as typed: off means start and end both 0, and the stored current stays. */
export function readGridWindow(data: FormData): Partial<Settings> {
  if (!data.get('gridOn')) return { gridWindowStartMin: 0, gridWindowEndMin: 0 };
  return {
    gridWindowStartMin: parseClock(String(data.get('gridFrom'))),
    gridWindowEndMin: parseClock(String(data.get('gridTo'))),
    gridWindowA: Number(data.get('gridWindowA')),
  };
}

/** A new installation says UTC, or nothing: offer the zone of the browser instead. */
export const shownTimezone = (stored: string, browser: string) =>
  stored === '' || stored === 'UTC' ? browser : stored;

/** One name per line; commas and spaces work too. */
export const parseHosts = (text: string) => text.toLowerCase().split(/[\s,]+/).filter(Boolean);

/** Sent only to change it: a new one, or '' to remove it. */
export function passwordPatch(typed: string, remove: boolean): { password?: string } {
  if (remove) return { password: '' };
  return typed ? { password: typed } : {};
}
