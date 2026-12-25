import { TICK_S, clamp } from '../../shared/energy.ts';
import type { ChargerState, SunTimes } from '../../shared/types.ts';
import type { Meters } from '../contracts.ts';
import { loadAt, stepPlant } from '../sim/plant.ts';

const START_SOC = 60;
const SUNRISE_HOUR = 7;
const SUNSET_HOUR = 19;

interface DemoOptions {
  charger: () => ChargerState;
  sun?: () => SunTimes | null;   // today's, so the panels agree with the controller's daylight
}

function fixedSun(now: number): SunTimes {
  return { sunrise: new Date(now).setHours(SUNRISE_HOUR, 0, 0, 0), sunset: new Date(now).setHours(SUNSET_HOUR, 0, 0, 0) };
}

/** Simulated live meters: the plant model in real time, fed with the charger's real draw. */
export function startDemoMeters(options: DemoOptions): Meters {
  let soc = START_SOC;
  let last = Date.now();
  return {
    read() {
      const now = Date.now();
      const load = loadAt('variable', now, options.sun?.() ?? fixedSun(now));
      const seconds = clamp((now - last) / 1000, 1, TICK_S);
      last = now;
      const step = stepPlant(soc, load.pvW, load.houseW + options.charger().powerW, seconds);
      soc = step.batterySoc;
      return { ...step, at: now };
    },
    close: async () => {},
  };
}
