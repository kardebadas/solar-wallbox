import { METER_STALE_MS } from '../shared/limits.ts';
import type { OutlookHour } from '../shared/outlook.ts';
import type { SurplusDay } from '../shared/surplus.ts';
import { startOfDay } from '../shared/time.ts';
import type { HistoryBucket, LiveState, Weather } from '../shared/types.ts';
import { formatClock, formatTime } from './format.ts';

export type Totals = Omit<HistoryBucket, 'start'>;

const KEYS = [
  'pvKwh', 'houseKwh', 'carKwh', 'carSolarKwh', 'importKwh', 'exportKwh', 'chargeKwh', 'dischargeKwh',
] as const satisfies readonly (keyof Totals)[];

export function sumBuckets(buckets: HistoryBucket[]): Totals {
  const totals = Object.fromEntries(KEYS.map((key) => [key, 0])) as unknown as Totals;
  for (const bucket of buckets) for (const key of KEYS) totals[key] += bucket[key];
  return totals;
}

/** A year of daily bars does not fit a phone: group them by local month. */
export function byMonth(buckets: HistoryBucket[]): HistoryBucket[] {
  const months = Map.groupBy(buckets, ({ start }) => {
    const date = new Date(start);
    return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  });
  return [...months].map(([start, group]) => ({ start, ...sumBuckets(group) }));
}

export const solarShare = (solarKwh: number, carKwh: number) =>
  carKwh > 0 ? (solarKwh / carKwh) * 100 : 0;

export const meterStale = ({ at, meter }: LiveState) => meter !== null && at - meter.at > METER_STALE_MS;

export const nextHours = (weather: Weather, now: number, count = 24) =>
  weather.hours.filter((hour) => hour.at > now - 3_600_000).slice(0, count);

export interface DayRow { label: string; pvKw: number | null; houseKw: number | null; }

/** All 96 quarter hours of a past day, so that gaps in the recording show as gaps. */
export function dayRows(points: SurplusDay['points']): DayRow[] {
  const byMinute = new Map(points.map((point) => [point.minute, point]));
  return Array.from({ length: 96 }, (_, i) => {
    const point = byMinute.get(i * 15);
    return { label: formatClock(i * 15), pvKw: kw(point?.pvW ?? null), houseKw: kw(point?.houseW ?? null) };
  });
}

/** One hour of the outlook, with recorded and expected values apart so they can be drawn differently. */
export interface OutlookRow {
  label: string;             // "Today 14:00" or "Tomorrow 14:00"
  forecastPvKw: number | null;
  actualPvKw: number | null;
  soc: number | null;
  projectedSoc: number | null;
  houseKw: number | null;
  expectedHouseKw: number | null;
}

const kw = (watts: number | null) => (watts === null ? null : watts / 1000);

export function outlookRows(hours: OutlookHour[], now: number): OutlookRow[] {
  const today = startOfDay(now);
  return hours.map((hour, i) => {
    // The last recorded hour also starts the projected line, so the two join.
    const joins = !hour.projected && hours[i + 1]?.projected === true;
    const projected = hour.projected || joins;
    return {
      label: `${startOfDay(hour.at) > today ? 'Tomorrow' : 'Today'} ${formatTime(hour.at)}`,
      forecastPvKw: kw(hour.forecastPvW),
      actualPvKw: kw(hour.actualPvW),
      soc: hour.projected ? null : hour.soc,
      projectedSoc: projected ? hour.soc : null,
      houseKw: hour.projected ? null : kw(hour.houseW),
      expectedHouseKw: projected ? kw(hour.houseW) : null,
    };
  });
}
