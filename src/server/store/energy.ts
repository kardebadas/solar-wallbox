import { carSolarW, toKwh } from '../../shared/energy.ts';
import { startOfDay, startOfHour } from '../../shared/time.ts';
import type { HistoryBucket, Sample } from '../../shared/types.ts';

type Flow = Exclude<keyof HistoryBucket, 'start'>;

const FLOWS: Record<Flow, (sample: Sample) => number> = {
  pvKwh: (s) => s.pvW,
  houseKwh: (s) => s.houseW,
  carKwh: (s) => s.carW,
  carSolarKwh: carSolarW,
  importKwh: (s) => Math.max(0, s.gridW),
  exportKwh: (s) => Math.max(0, -s.gridW),
  chargeKwh: (s) => Math.max(0, -s.batteryW),
  dischargeKwh: (s) => Math.max(0, s.batteryW),
};

function emptyBucket(start: number): HistoryBucket {
  const zeros = Object.fromEntries(Object.keys(FLOWS).map((flow) => [flow, 0]));
  return { start, ...(zeros as Record<Flow, number>) };
}

/** Sums samples (oldest first) into local hours or local days. */
export function historyBuckets(samples: Iterable<Sample>, hourly: boolean): HistoryBucket[] {
  const bucketStart = hourly ? startOfHour : startOfDay;
  const buckets = new Map<number, HistoryBucket>();
  // ponytail: one Date per row (about 1M for a year); aggregate in SQL if the 365-day view gets slow.
  for (const sample of samples) {
    const start = bucketStart(sample.at);
    const bucket = buckets.get(start) ?? emptyBucket(start);
    buckets.set(start, bucket);
    for (const [flow, watts] of Object.entries(FLOWS)) bucket[flow as Flow] += toKwh(watts(sample));
  }
  return [...buckets.values()];
}
