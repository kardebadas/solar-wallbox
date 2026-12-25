export interface SampledValue { value: string; measurand?: string; unit?: string; phase?: string }
export interface MeterValue { timestamp: string; sampledValue: SampledValue[] }
export interface Readings { powerW?: number; currentA?: number; energyWh?: number }

const DEFAULT_MEASURAND = 'Energy.Active.Import.Register';

// ponytail: trusts the charger's clock (it takes ours from BootNotification and Heartbeat);
// a box more than this behind would have every reading ignored.
export const OLD_MS = 120_000;

/** Sent from the offline queue: history, not what is happening now. */
export const isOld = (timestamp: string): boolean => Date.now() - Date.parse(timestamp) > OLD_MS;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The total when the charger sends one, otherwise the phases combined. */
function pick(samples: SampledValue[], measurand: string, combine: (values: number[]) => number): number | undefined {
  const found = samples
    .filter((s) => (s.measurand ?? DEFAULT_MEASURAND) === measurand && s.phase !== 'N')
    .map((s) => ({ phase: s.phase, value: Number.parseFloat(s.value) * (s.unit?.startsWith('k') ? 1000 : 1) }))
    .filter((s) => Number.isFinite(s.value));
  if (found.length === 0) return undefined;
  return found.find((s) => !s.phase)?.value ?? combine(found.map((s) => s.value));
}

/** Latest power, current and energy register, converted to W, A and Wh. */
export function readMeterValues(meterValues: MeterValue[]): Readings {
  const readings: Readings = {};
  for (const { sampledValue } of meterValues) {
    const powerW = pick(sampledValue, 'Power.Active.Import', sum);
    const currentA = pick(sampledValue, 'Current.Import', (values) => Math.max(...values));
    const energyWh = pick(sampledValue, DEFAULT_MEASURAND, sum);
    if (powerW !== undefined) readings.powerW = powerW;
    if (currentA !== undefined) readings.currentA = currentA;
    if (energyWh !== undefined) readings.energyWh = energyWh;
  }
  return readings;
}
