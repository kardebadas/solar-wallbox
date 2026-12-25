/** The learned surplus hours from the recorded samples, worked out once per local day. */
import { learnSurplus, MAX_BACK_DAYS, type SurplusReport } from '../shared/surplus.ts';
import { addDays, startOfDay } from '../shared/time.ts';
import type { Settings } from '../shared/types.ts';
import type { Store } from './store/db.ts';

export type SurplusReports = (settings: Settings, now: number) => SurplusReport;

export function surplusReports(store: Pick<Store, 'quarterHours'>): SurplusReports {
  let cached: { key: string; report: SurplusReport } | null = null;
  return (settings, now) => {
    const today = startOfDay(now);
    const key = [today, settings.surplusLookbackDays, settings.minCurrentA, settings.voltageV].join();
    if (cached?.key === key) return cached.report;
    const quarters = store.quarterHours(startOfDay(addDays(today, -MAX_BACK_DAYS)), today);
    cached = { key, report: learnSurplus(quarters, settings, now) };
    return cached.report;
  };
}
