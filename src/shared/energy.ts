import type { Sample } from './types.ts';

export const TICK_S = 30;

export function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** Energy of a power held for some seconds; pass the sum of per-tick watts for a total. */
export function toKwh(watts: number, seconds = TICK_S): number {
  return (watts * seconds) / 3_600_000;
}

/** The average power that moved this energy in that time. */
export function toWatts(kwh: number, seconds: number): number {
  return (kwh * 3_600_000) / seconds;
}

/** The part of the car's power that came neither from the battery nor from the grid. */
export function carSolarW(sample: Pick<Sample, 'carW' | 'batteryW' | 'gridW'>): number {
  return clamp(sample.carW - Math.max(0, sample.batteryW) - Math.max(0, sample.gridW), 0, sample.carW);
}
