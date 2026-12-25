/** What the sun, the house and the battery are expected to do today and tomorrow. */
import { clamp, toKwh } from '../shared/energy.ts';
import { METER_STALE_MS } from '../shared/limits.ts';
import type { BatteryOutlook, Outlook, OutlookHour } from '../shared/outlook.ts';
import { addDays, startOfDay, startOfHour } from '../shared/time.ts';
import type { MeterReading, Sample, Settings } from '../shared/types.ts';
import { houseW } from './control/decide.ts';

const HOUR_MS = 3_600_000;
const RECENT_MS = 15 * 60_000;
export const HISTORY_DAYS = 7;

export interface OutlookInput {
  now: number;
  settings: Settings;
  meter: MeterReading | null;
  samples: Sample[];                        // the last HISTORY_DAYS days, oldest first
  tiltedWm2: ReadonlyMap<number, number>;   // radiation on the panels by hour start
  pvW?: ReadonlyMap<number, number>;        // or their power, from a provider that says it
}

type Expected = (at: number) => number | null;

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);
const mean = (values: number[]): number | null => (values.length === 0 ? null : sum(values) / values.length);

/** Battery power plus grid import: what the panels are not covering. */
const netDrawW = (flow: Pick<Sample, 'batteryW' | 'gridW'>): number => flow.batteryW + flow.gridW;

/** The house load usual for that hour of the day, else that of the last 15 minutes. */
function expectedHouse(samples: Sample[], recent: Sample[]): Expected {
  const byClock = Map.groupBy(samples, (sample) => new Date(sample.at).getHours());
  const fallback = mean(recent.map((sample) => sample.houseW));
  return (at) => mean((byClock.get(new Date(at).getHours()) ?? []).map((sample) => sample.houseW)) ?? fallback;
}

/** A provider's own power figure already counts the system's losses. */
function forecastPvW(settings: Settings, wm2: number | undefined, direct: number | undefined): number | null {
  const { pvPeakKw, systemEfficiencyPct, inverterMaxKw } = settings;
  if (pvPeakKw <= 0) return null;
  const watts = direct ?? (wm2 === undefined ? null : (pvPeakKw * wm2 * systemEfficiencyPct) / 100);
  if (watts === null) return null;
  return inverterMaxKw > 0 ? Math.min(watts, inverterMaxKw * 1000) : watts;
}

/** Local today 00:00 to the end of tomorrow: 47 or 49 hours around a clock change. */
function outlookHours({ now, settings, samples, tiltedWm2, pvW }: OutlookInput, expected: Expected): OutlookHour[] {
  const recorded = Map.groupBy(samples, (sample) => startOfHour(sample.at));
  const hours: OutlookHour[] = [];
  const end = addDays(startOfDay(now), 2);
  for (let at = startOfDay(now); at < end; at += HOUR_MS) {
    const past = recorded.get(at) ?? [];
    const projected = at > now;
    hours.push({
      at,
      forecastPvW: forecastPvW(settings, tiltedWm2.get(at), pvW?.get(at)),
      actualPvW: mean(past.map((sample) => sample.pvW)),
      houseW: projected ? expected(at) : mean(past.map((sample) => sample.houseW)),
      soc: past.at(-1)?.batterySoc ?? null,
      projected,
    });
  }
  return hours;
}

/**
 * Walks the battery from now through the coming hours, writing `soc` into the future ones,
 * until a forecast is missing. Surplus above 100 % is lost (zero export). Returns when the
 * minimum level is first reached.
 */
function project(hours: OutlookHour[], input: OutlookInput, startSoc: number, expected: Expected): number | null {
  const { batteryKwh, batteryFloorSoc: floor } = input.settings;
  let soc = startSoc;
  let minimumAt: number | null = null;
  for (const hour of hours.filter(({ at }) => at + HOUR_MS > input.now)) {
    const from = Math.max(hour.at, input.now);
    const duration = hour.at + HOUR_MS - from;
    const house = expected(hour.at);
    if (hour.forecastPvW === null || house === null) break;
    const next = soc + (toKwh(hour.forecastPvW - house, duration / 1000) / batteryKwh) * 100;
    if (minimumAt === null && next <= floor && next < soc) {
      minimumAt = Math.round(from + duration * Math.max(0, (soc - floor) / (soc - next)));
    }
    soc = clamp(next, Math.min(floor, soc), 100);
    if (hour.projected) hour.soc = soc;
  }
  return minimumAt;
}

function battery(settings: Settings, meter: MeterReading, recent: Sample[]): Omit<BatteryOutlook, 'minimumAt'> {
  const { batteryKwh, batteryFloorSoc } = settings;
  const soc = meter.batterySoc;
  const usableKwh = (Math.max(0, soc - batteryFloorSoc) / 100) * batteryKwh;
  const hoursAt = (netW: number | null) => (netW !== null && netW > 0 ? (usableKwh * 1000) / netW : null);
  const missingWh = ((100 - soc) / 100) * batteryKwh * 1000;
  return {
    soc,
    capacityKwh: batteryKwh,
    usableKwh,
    hoursLeftNow: hoursAt(netDrawW(meter)),
    hoursLeftAvg15: hoursAt(mean(recent.map(netDrawW))),
    hoursToFull: meter.batteryW < 0 ? missingWh / -meter.batteryW : null,
  };
}

function forecastKwh(hours: OutlookHour[]): number | null {
  const known = hours.flatMap((hour) => hour.forecastPvW ?? []);
  return known.length === 0 ? null : toKwh(sum(known), HOUR_MS / 1000);
}

export function buildOutlook(input: OutlookInput): Outlook {
  const { now, settings, samples } = input;
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const meter = input.meter && now - input.meter.at <= METER_STALE_MS ? input.meter : null;
  const recent = samples.filter((sample) => sample.at > now - RECENT_MS);
  const expected = expectedHouse(samples, recent);
  const hours = outlookHours(input, expected);
  const stored = meter && !meter.noSoc && settings.batteryKwh > 0
    ? { ...battery(settings, meter, recent), minimumAt: project(hours, input, meter.batterySoc, expected) }
    : null;
  return {
    hours,
    // No day total without the early hours (a forecast first asked for later in the day).
    todayForecastKwh: hours[3].forecastPvW === null ? null : forecastKwh(hours.filter((hour) => hour.at < tomorrow)),
    todayActualKwh: toKwh(sum(samples.filter((sample) => sample.at >= today).map((sample) => sample.pvW))),
    tomorrowForecastKwh: forecastKwh(hours.filter((hour) => hour.at >= tomorrow)),
    consumptionNowW: meter ? houseW(meter, 0) : null,
    consumptionAvg15W: mean(recent.map((sample) => houseW(sample, 0))),
    battery: stored,
  };
}
