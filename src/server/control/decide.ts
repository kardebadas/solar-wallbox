import { clamp } from '../../shared/energy.ts';
import { METER_STALE_MS } from '../../shared/limits.ts';
import { hasSurplus } from '../../shared/surplus.ts';
import { inGridWindow, minuteOfDay } from '../../shared/time.ts';
import type { Decision, DecisionReason, MeterReading, Settings, SunTimes } from '../../shared/types.ts';
import type { ControlInput } from '../contracts.ts';

/** How long after a change the readings may still show the old current. */
export const SETTLE_MS = 15_000;

/** Following live surplus, a running charge stops only after this long without it. */
export const SURPLUS_HOLD_MS = 600_000;

const DAYLIGHT_PV_W = 50;
const RESUME_MARGIN_SOC = 3;
const PROBE_SOC = 98;
const PROBE_TOLERANCE_W = 100;
const PROBE_LEAD_A = 2;

type Target = Pick<Decision, 'currentA' | 'reason'>;

/** Consumption of the house without the car. */
export function houseW(meter: MeterReading, carW: number): number {
  return Math.max(0, meter.pvW + meter.batteryW + meter.gridW - carW);
}

/** Whether this reading has surplus enough for the minimum current, curtailed panels included. */
export function showsSurplus(meter: MeterReading, carW: number, settings: Settings): boolean {
  return hasSurplus({ pvW: meter.pvW, houseW: houseW(meter, carW), batterySoc: meter.batterySoc }, settings);
}

export function decide(input: ControlInput): Decision {
  const fresh = input.meter && input.now - input.meter.at <= METER_STALE_MS ? input.meter : null;
  const surplusW = fresh ? input.chargerPowerW - fresh.batteryW - fresh.gridW : 0;
  return { ...modeTarget(input, fresh, surplusW), surplusW };
}

function stop(reason: DecisionReason): Target {
  return { currentA: 0, reason };
}

function modeTarget(input: ControlInput, meter: MeterReading | null, surplusW: number): Target {
  const { mode } = input.settings;
  if (mode === 'off') return stop('off');
  return mode === 'fast' ? fastTarget(input, meter) : solarTarget(input, meter, surplusW);
}

function fastTarget(input: ControlInput, meter: MeterReading | null): Target {
  // Without a meter the grid limit cannot be checked, so never the maximum.
  if (!meter) return { currentA: input.settings.minCurrentA, reason: 'no-data' };
  return whenSettled(input, meter, () => ({ currentA: input.settings.maxCurrentA, reason: 'fast' }));
}

function solarTarget(input: ControlInput, meter: MeterReading | null, surplusW: number): Target {
  const windowA = gridWindowFloorA(input);
  if (!meter) return blindTarget(input, windowA > 0);
  if (windowA === 0 && !isDaylight(input, meter.pvW)) return stop('night');
  if (isBatteryLow(input, meter)) return stop('battery-low');
  if (windowA > 0) return whenSettled(input, meter, () => atLeast(windowA, followSurplus(input, meter, surplusW)));
  if (outsideSurplusHours(input)) return stop('waiting-surplus-hour');
  return whenSettled(input, meter, () =>
    lacksLiveSurplus(input, meter) ? stop('waiting-surplus') : followSurplus(input, meter, surplusW));
}

/** Learned hours: Smart mode charges on its own only inside them. */
function outsideSurplusHours({ now, learned }: ControlInput): boolean {
  if (learned.source !== 'history') return false;
  const minute = minuteOfDay(now);
  return minute < learned.startMin || minute >= learned.endMin;
}

/** No learned hours: wait for surplus, and keep a running charge through a short lack of it. */
function lacksLiveSurplus(input: ControlInput, meter: MeterReading): boolean {
  const { learned, settings, chargerPowerW, previousA, surplusAt, now } = input;
  if (learned.source !== 'live' || showsSurplus(meter, chargerPowerW, settings)) return false;
  return previousA === 0 || now - surplusAt >= SURPLUS_HOLD_MS;
}

/** Solar mode without a fresh meter: never above the minimum, and a low battery stays low. */
function blindTarget(input: ControlInput, inWindow: boolean): Target {
  const { sun, now, settings, previousReason, learned } = input;
  if (!inWindow && sun && !isSunUp(sun, now)) return stop('night');
  if (settings.batteryFloorSoc > 0 && previousReason === 'battery-low') return stop('battery-low');
  const minimum: Target = { currentA: settings.minCurrentA, reason: 'no-data' };
  if (inWindow) return minimum;
  if (outsideSurplusHours(input)) return stop('waiting-surplus-hour');
  // Following live surplus, there is none to follow without a meter.
  return sun && learned.source === 'history' ? minimum : stop('no-data');
}

/** The current the grid charging window guarantees now; 0 outside it. */
function gridWindowFloorA({ now, settings }: ControlInput): number {
  return inGridWindow(settings, now) ? clamp(settings.gridWindowA, settings.minCurrentA, settings.maxCurrentA) : 0;
}

/** Raises a solar target to the window's current; more from the sun stays. */
function atLeast(floorA: number, target: Target): Target {
  if (floorA === 0 || (target.reason !== 'minimum' && target.currentA >= floorA)) return target;
  return { currentA: floorA, reason: 'grid-window' };
}

function isSunUp(sun: SunTimes, now: number): boolean {
  return now >= sun.sunrise && now < sun.sunset;
}

function isDaylight({ sun, now }: ControlInput, pvW: number): boolean {
  return sun ? isSunUp(sun, now) : pvW > DAYLIGHT_PV_W;
}

function isBatteryLow({ settings, previousReason }: ControlInput, { batterySoc, noSoc }: MeterReading): boolean {
  const floor = settings.batteryFloorSoc;
  if (floor <= 0 || noSoc) return false;
  const needed = previousReason === 'battery-low' ? Math.min(floor + RESUME_MARGIN_SOC, 100) : floor;
  return batterySoc < needed;
}

/** Computes a new current only from readings that reflect the last command. */
function whenSettled(input: ControlInput, meter: MeterReading, wanted: () => Target): Target {
  return unsettledTarget(input, meter.at) ?? limitByGrid(input, meter, wanted());
}

/** Null once the readings reflect the last command; until then, what to offer instead. */
function unsettledTarget(input: ControlInput, meterAt: number): Target | null {
  const { now, previousA, previousReason, changedAt, chargerPowerW, chargerPowerAt, settings } = input;
  const settledAt = changedAt + SETTLE_MS;
  // Paused and drawing nothing matches the command however old the reading is, so a silent
  // idle charger cannot block the restart.
  const powerPending = chargerPowerAt < settledAt && !(previousA === 0 && chargerPowerW === 0);
  if (meterAt >= settledAt && !powerPending) return null;
  const heldA = previousA === 0 ? 0 : clamp(previousA, settings.minCurrentA, settings.maxCurrentA);
  if (!powerPending || now - changedAt < METER_STALE_MS) return { currentA: heldA, reason: previousReason };
  return { currentA: Math.min(heldA, settings.minCurrentA), reason: 'no-data' };
}

function followSurplus(input: ControlInput, meter: MeterReading, surplusW: number): Target {
  const { minCurrentA, maxCurrentA, voltageV } = input.settings;
  const surplusA = Math.floor(surplusW / voltageV);
  const probeA = probeCurrent(input, meter);
  const wantedA = Math.max(surplusA, probeA);
  const currentA = clamp(wantedA, minCurrentA, maxCurrentA);
  if (wantedA < minCurrentA) return { currentA, reason: 'minimum' };
  return { currentA, reason: currentA > surplusA ? 'probing' : 'surplus' };
}

/**
 * With a full battery and zero export the panels are curtailed, so spare power cannot be
 * measured: ask for one amp more and see whether the battery or grid has to pay for it.
 * Returns 0 when probing is not allowed.
 */
function probeCurrent(input: ControlInput, meter: MeterReading): number {
  const { previousA, chargerPowerW, settings } = input;
  const curtailed =
    meter.batterySoc >= PROBE_SOC && meter.gridW <= PROBE_TOLERANCE_W && meter.batteryW <= PROBE_TOLERANCE_W;
  if (!curtailed || previousA < settings.minCurrentA) return 0;
  return Math.min(previousA + 1, Math.floor(chargerPowerW / settings.voltageV) + PROBE_LEAD_A);
}

function limitByGrid(input: ControlInput, meter: MeterReading, target: Target): Target {
  const { importLimitW, voltageV, minCurrentA } = input.settings;
  const headroomA = Math.floor((importLimitW - (meter.gridW - input.chargerPowerW)) / voltageV);
  if (target.currentA <= headroomA) return target;
  return { currentA: headroomA < minCurrentA ? 0 : headroomA, reason: 'grid-limit' };
}
