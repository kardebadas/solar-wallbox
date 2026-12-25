/** From raw payloads to a `MeterReading`; the same for every source. */
import type { Metric, MetricSource } from '../../shared/source.ts';
import type { MeterReading } from '../../shared/types.ts';
import type { Known } from '../contracts.ts';

/** The value at a dot path such as `meters.0.power`; undefined when it is not there. */
export function valueAt(json: unknown, path: string): unknown {
  let node = json;
  for (const key of path.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/** Numbers and numeric strings only: `Number` would read '', null and true as numbers. */
function toNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  return typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
}

export function readValue(metric: Metric, raw: unknown, { scale, invert }: MetricSource): number | null {
  const value = toNumber(raw) * scale * (invert ? -1 : 1) + 0;   // + 0: no -0
  if (!Number.isFinite(value)) return null;
  if (metric === 'batterySoc' && (value < 0 || value > 100)) return null;
  if (metric === 'pvW') return Math.max(0, value); // panels never draw; night offsets read slightly negative
  return value;
}

/**
 * Null until every mapped value has arrived. `at` is the oldest, so one stuck field shows.
 * Unmapped battery values read 0: there is no battery.
 */
export function toReading(known: Known, wanted: readonly Metric[]): MeterReading | null {
  const found = wanted.flatMap((metric) => known[metric] ?? []);
  if (wanted.length === 0 || found.length < wanted.length) return null;
  return {
    pvW: known.pvW?.value ?? 0,
    gridW: known.gridW?.value ?? 0,
    batteryW: known.batteryW?.value ?? 0,
    batterySoc: known.batterySoc?.value ?? 0,
    ...(wanted.includes('batterySoc') ? {} : { noSoc: true }),
    at: Math.min(...found.map(({ at }) => at)),
  };
}
