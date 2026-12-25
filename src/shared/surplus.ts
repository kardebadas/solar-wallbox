/** Which hours of the day had solar surplus lately: what Smart mode learns, as pure rules. */
import { toKwh } from './energy.ts';
import { addDays, minuteOfDay, startOfDay } from './time.ts';
import type { Settings } from './types.ts';

export const QUARTER_S = 900;
/** Days further back than this are never looked at. */
export const MAX_BACK_DAYS = 60;

const QUARTER_MS = QUARTER_S * 1000;
/** A day has data with this many of the 36 quarter hours from 08:00 to 17:00. */
const DAY_FROM_MIN = 8 * 60;
const DAY_TO_MIN = 17 * 60;
const MIN_QUARTERS = 28;
const PRODUCING_W = 100;
const FULL_SOC = 98;
const CURTAILED_MIN_PV_W = 300;
const CURTAILED_TOLERANCE_W = 100;

/** 15-minute averages; `at` is the start, `houseW` never includes the car. */
export interface Quarter { at: number; pvW: number; houseW: number; batterySoc: number; }

export interface SurplusDay {
  day: number;                     // local midnight, epoch ms
  productionStart: number | null;  // minutes after local midnight, like the two below
  surplusStart: number | null;
  surplusEnd: number | null;
  pvKwh: number;
  houseKwh: number;
  points: { minute: number; pvW: number; houseW: number }[];
}

/** `history`: the hours to charge in. `live`: none learned, follow the measured surplus. */
export type SurplusWindow = { daysUsed: number; daysWithSurplus: number } & (
  | { source: 'history'; startMin: number; endMin: number }
  | { source: 'live'; startMin: null; endMin: null }
);

export interface SurplusReport { window: SurplusWindow; days: SurplusDay[]; }

/** No restriction, for a simulation run without history. */
export const WHOLE_DAY: SurplusWindow = {
  source: 'history', startMin: 0, endMin: 24 * 60, daysUsed: 0, daysWithSurplus: 0,
};

type Need = Pick<Settings, 'minCurrentA' | 'voltageV'>;

/** Enough for the minimum current, or a full battery whose zero-export inverter is holding the panels back. */
export function hasSurplus({ pvW, houseW, batterySoc }: Omit<Quarter, 'at'>, { minCurrentA, voltageV }: Need): boolean {
  if (pvW - houseW >= minCurrentA * voltageV) return true;
  return batterySoc >= FULL_SOC && pvW >= CURTAILED_MIN_PV_W && pvW >= houseW - CURTAILED_TOLERANCE_W;
}

function hasData(quarters: Quarter[]): boolean {
  const daytime = quarters.filter(({ at }) => minuteOfDay(at) >= DAY_FROM_MIN && minuteOfDay(at) < DAY_TO_MIN);
  return daytime.length >= MIN_QUARTERS;
}

function dayStats(day: number, quarters: Quarter[], settings: Need): SurplusDay {
  const surplus = quarters.filter((quarter) => hasSurplus(quarter, settings));
  // The first quarter of every two in a row.
  const pairs = surplus.filter((quarter, i) => surplus[i + 1]?.at === quarter.at + QUARTER_MS);
  const producing = quarters.find((quarter) => quarter.pvW > PRODUCING_W);
  const kwh = (watts: (quarter: Quarter) => number) =>
    toKwh(quarters.reduce((sum, quarter) => sum + watts(quarter), 0), QUARTER_S);
  return {
    day,
    productionStart: producing ? minuteOfDay(producing.at) : null,
    surplusStart: pairs.length ? minuteOfDay(pairs[0].at) : null,
    surplusEnd: pairs.length ? minuteOfDay(pairs[pairs.length - 1].at) + (2 * QUARTER_S) / 60 : null,
    pvKwh: kwh((q) => q.pvW),
    houseKwh: kwh((q) => q.houseW),
    points: quarters.map(({ at, pvW, houseW }) => ({ minute: minuteOfDay(at), pvW, houseW })),
  };
}

/** The middle value; of two middle ones the later when `later`, else the earlier. */
function median(values: number[], later: boolean): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[later ? Math.floor(sorted.length / 2) : Math.ceil(sorted.length / 2) - 1];
}

/** The median surplus hours, when at least a third of the days had surplus. */
export function learnedWindow(days: Pick<SurplusDay, 'surplusStart' | 'surplusEnd'>[]): SurplusWindow {
  const starts = days.flatMap((day) => day.surplusStart ?? []);
  const ends = days.flatMap((day) => day.surplusEnd ?? []);
  const counts = { daysUsed: days.length, daysWithSurplus: starts.length };
  const live: SurplusWindow = { ...counts, source: 'live', startMin: null, endMin: null };
  if (starts.length === 0 || starts.length < Math.ceil(days.length / 3)) return live;
  const startMin = median(starts, true);
  const endMin = median(ends, false);
  // Days with surplus at quite different times can cross: an empty window would never charge.
  return startMin < endMin ? { ...counts, source: 'history', startMin, endMin } : live;
}

/** From the most recent days before today with data; `quarters` are oldest first. */
export function learnSurplus(quarters: Quarter[], settings: Settings, now: number): SurplusReport {
  const byDay = Map.groupBy(quarters, (quarter) => startOfDay(quarter.at));
  const days: SurplusDay[] = [];
  for (let back = 1; back <= MAX_BACK_DAYS && days.length < settings.surplusLookbackDays; back++) {
    const day = startOfDay(addDays(now, -back));
    const recorded = byDay.get(day) ?? [];
    if (hasData(recorded)) days.push(dayStats(day, recorded, settings));
  }
  return { window: learnedWindow(days), days };
}
