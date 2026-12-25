import { METER_STALE_MS } from '../../shared/limits.ts';
import type { ChargerState, MeterReading } from '../../shared/types.ts';
import { houseW } from './decide.ts';

/** Live MeterValues come every 10 s; older than this, none are coming. */
const ESTIMATE_AFTER_MS = 30_000;

interface Offer { offeredA: number; voltageV: number; meter: MeterReading | null; now: number; }

/**
 * A charging wallbox may send no live MeterValues for hours (it replays its offline queue
 * first): then take the offered current as drawn. That includes the fresh 0 W it reports on the
 * change to `charging`, which would count the car as house load and trip the grid limit.
 * Never more than everything being consumed,
 * or a car that draws less than offered would make the surplus grow on itself every tick.
 * ponytail: such a car also gets the house load counted as its own, up to the offer;
 * subtract an expected house load if the history shows it matters.
 */
export function withEstimate(state: ChargerState, { offeredA, voltageV, meter, now }: Offer): ChargerState {
  if (state.status !== 'charging' || (state.powerW > 0 && now - state.powerAt <= ESTIMATE_AFTER_MS)) return state;
  const offeredW = offeredA * voltageV;
  const fresh = meter && now - meter.at <= METER_STALE_MS;
  const powerW = fresh ? Math.min(offeredW, houseW(meter, 0)) : offeredW;
  return { ...state, powerW, powerAt: now, powerEstimated: true };
}
