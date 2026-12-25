import { TICK_S, carSolarW, toKwh } from '../../shared/energy.ts';
import { WHOLE_DAY, type SurplusWindow } from '../../shared/surplus.ts';
import type { DecisionReason, Sample, Settings, SimulateRequest, SimulateResult, SunTimes } from '../../shared/types.ts';
import { decide, showsSurplus } from '../control/decide.ts';
import { loadAt, stepPlant } from './plant.ts';
import type { Load } from './plant.ts';

const DAY_MS = 86_400_000;
const DEFAULT_SOC = 50;

interface SimulateBase { settings: Settings; sun: SunTimes; recorded?: Sample[]; learned?: SurplusWindow; }

function plantSample(soc: number, load: Load, offeredA: number, voltageV: number): Sample {
  const carW = offeredA * voltageV;
  const step = stepPlant(soc, load.pvW, load.houseW + carW);
  return { at: load.at, houseW: load.houseW, carW, offeredA, ...step };
}

/** The simulated world after a tick, plus what the control loop remembers. */
export interface SimState { sample: Sample; changedAt: number; reason: DecisionReason; surplusAt: number; }

export interface TickInput {
  previous: SimState;
  load: Load;
  settings: Settings;
  sun: SunTimes;
  charger?: { powerW: number; at: number };   // defaults to the true, current draw
  learned?: SurplusWindow;                    // defaults to the whole day
}

export function initialState(soc: number, load: Load, voltageV: number): SimState {
  return { sample: plantSample(soc, load, 0, voltageV), changedAt: 0, reason: 'off', surplusAt: 0 };
}

/** One controller tick: it sees the previous sample as its meters and sets the next current. */
export function simulateTick({ previous, load, settings, sun, charger, learned = WHOLE_DAY }: TickInput): SimState {
  const { pvW, gridW, batteryW, batterySoc, carW, offeredA } = previous.sample;
  const meter = { pvW, gridW, batteryW, batterySoc, at: load.at };
  const chargerPowerW = charger?.powerW ?? carW;
  const { currentA, reason } = decide({
    now: load.at,
    settings,
    meter,
    chargerPowerW,
    chargerPowerAt: charger?.at ?? load.at,
    previousA: offeredA,
    previousReason: previous.reason,
    changedAt: previous.changedAt,
    sun,
    learned,
    surplusAt: previous.surplusAt,
  });
  const surplusAt = showsSurplus(meter, chargerPowerW, settings) ? load.at : previous.surplusAt;
  const sample = plantSample(batterySoc, load, currentA, settings.voltageV);
  return { sample, reason, surplusAt, changedAt: currentA === offeredA ? previous.changedAt : load.at };
}

function midnight(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}

/** The loads to run through, with the sun times moved onto the same day. */
function dayProfile(request: SimulateRequest, base: SimulateBase): { loads: Load[]; sun: SunTimes } {
  const { scenario } = request;
  if (scenario !== 'recorded') {
    const start = midnight(base.sun.sunrise);
    // ponytail: always 24 h, so the two DST days are an hour off.
    const loads = Array.from({ length: DAY_MS / 1000 / TICK_S }, (_, i) =>
      loadAt(scenario, start + i * TICK_S * 1000, base.sun));
    return { loads, sun: base.sun };
  }
  const loads = base.recorded ?? [];
  if (loads.length === 0) return { loads, sun: base.sun };
  const shift = midnight(loads[0].at) - midnight(base.sun.sunrise);
  return { loads, sun: { sunrise: base.sun.sunrise + shift, sunset: base.sun.sunset + shift } };
}

function totalsOf(series: Sample[]): SimulateResult['totals'] {
  const kwh = (watts: (sample: Sample) => number) => toKwh(series.reduce((sum, s) => sum + watts(s), 0));
  return {
    carKwh: kwh((s) => s.carW),
    carSolarKwh: kwh(carSolarW),
    importKwh: kwh((s) => s.gridW),
    pvKwh: kwh((s) => s.pvW),
  };
}

/**
 * Runs the controller over one day against the plant model. A recorded day replays the
 * measured PV, which was already curtailed whenever the battery was full.
 */
export function simulate(request: SimulateRequest, base: SimulateBase): SimulateResult {
  const settings: Settings = { ...base.settings, mode: 'solar', ...request.settings };
  const { loads, sun } = dayProfile(request, base);
  const series: Sample[] = [];
  if (loads.length > 0) {
    const soc = request.startSoc ?? base.recorded?.[0]?.batterySoc ?? DEFAULT_SOC;
    let state = initialState(soc, loads[0], settings.voltageV);
    for (const load of loads) {
      state = simulateTick({ previous: state, load, settings, sun, learned: base.learned });
      series.push(state.sample);
    }
  }
  return { series, totals: totalsOf(series) };
}
