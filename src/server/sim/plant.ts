import { TICK_S, clamp } from '../../shared/energy.ts';
import type { Sample, Scenario, SunTimes } from '../../shared/types.ts';

const BATTERY_WH = 10_000;
const BATTERY_MAX_W = 6_000;
const PV_PEAK_W = 6_000;
const CLOUD_BLOCK_MS = 5 * 60_000;

export type Sky = Exclude<Scenario, 'recorded'>;

/** What the outside world offers at one instant; `pvW` is what the panels could produce. */
export type Load = Pick<Sample, 'at' | 'pvW' | 'houseW'>;

export type PlantStep = Pick<Sample, 'pvW' | 'gridW' | 'batteryW' | 'batterySoc'>;

/** Deterministic pseudo-random number in [0, 1). */
function noise(seed: number): number {
  const x = Math.sin((seed + 1) * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function skyFactor(sky: Sky, block: number): number {
  if (sky === 'sunny') return 1;
  if (sky === 'cloudy') return 0.15 + 0.2 * noise(block);
  return noise(block) < 0.4 ? 0.3 : 1;
}

function pvAt(sky: Sky, at: number, sun: SunTimes): number {
  const dayPart = (at - sun.sunrise) / (sun.sunset - sun.sunrise);
  if (!(dayPart > 0 && dayPart < 1)) return 0;   // also a day without a sunrise (0 / 0)
  const block = Math.floor((at - sun.sunrise) / CLOUD_BLOCK_MS);
  return Math.round(PV_PEAK_W * Math.sin(Math.PI * dayPart) * skyFactor(sky, block));
}

/** Standby consumption with a morning and an evening peak. */
function houseAt(at: number): number {
  const date = new Date(at);
  const hour = date.getHours() + date.getMinutes() / 60;
  const peak = (centre: number, width: number) => Math.exp(-(((hour - centre) / width) ** 2));
  return Math.round(350 + 600 * peak(7.5, 1) + 900 * peak(20, 1.5));
}

export function loadAt(sky: Sky, at: number, sun: SunTimes): Load {
  return { at, pvW: pvAt(sky, at, sun), houseW: houseAt(at) };
}

/**
 * One step of a zero-export hybrid inverter: the battery takes the surplus and covers the
 * deficit, the grid covers what is left, and unused PV is curtailed.
 * ponytail: no conversion losses or charge taper near full; add them if simulations drift.
 */
export function stepPlant(soc: number, pvAvailableW: number, loadW: number, seconds = TICK_S): PlantStep {
  const whToW = 3600 / seconds;
  const chargeLimitW = Math.min(BATTERY_MAX_W, ((100 - soc) / 100) * BATTERY_WH * whToW);
  const dischargeLimitW = Math.min(BATTERY_MAX_W, (soc / 100) * BATTERY_WH * whToW);
  const batteryW = clamp(loadW - pvAvailableW, -chargeLimitW, dischargeLimitW) + 0; // no -0
  return {
    pvW: Math.min(pvAvailableW, loadW - batteryW),
    gridW: Math.max(0, loadW - pvAvailableW - batteryW),
    batteryW,
    batterySoc: clamp(soc - (batteryW / whToW / BATTERY_WH) * 100, 0, 100),
  };
}
