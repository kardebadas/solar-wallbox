/** What the energy scene shows, worked out from a live state. No React, no DOM. */
import { clamp } from '../../../shared/energy.ts';
import { sunOn } from '../../../shared/time.ts';
import type { ChargerStatus, LiveState } from '../../../shared/types.ts';
import { formatPct, formatPower } from '../../format.ts';
import { meterStale } from '../../summary.ts';
import type { Color } from '../Chart.tsx';

/** Below this a line counts as idle. */
export const IDLE_W = 50;

export interface FlowNode {
  id: Color;
  label: string;
  note: string;              // direction or state, in words
  watts: number | null;      // positive = flows from the node into the inverter
}

export type Sky = 'producing' | 'dim' | 'night';
export type CarLook = 'offline' | 'fault' | 'empty' | 'plugged' | 'paused' | 'charging';

export interface Scene {
  nodes: Record<Color, FlowNode>;
  sky: Sky;
  soc: number | null;
  car: CarLook;
  stale: boolean;            // the inverter readings are old: nothing should move
}

const CAR: Record<ChargerStatus, [CarLook, note: string]> = {
  offline: ['offline', 'no connection'],
  faulted: ['fault', 'fault'],
  unavailable: ['fault', 'unavailable'],
  available: ['empty', 'no car'],
  preparing: ['plugged', 'plugged in, waiting'],
  finishing: ['plugged', 'finishing'],
  suspendedEV: ['paused', 'paused by the car'],
  suspendedEVSE: ['paused', 'paused'],
  charging: ['charging', 'charging'],
};

const carNote = ({ status, powerEstimated }: LiveState['charger']) =>
  `${CAR[status][1]}${powerEstimated ? ', estimated' : ''}`;

function direction(watts: number | null, into: string, out: string): string {
  if (watts === null) return '';
  if (Math.abs(watts) < IDLE_W) return 'idle';
  return watts > 0 ? into : out;
}

function nodes({ meter, houseW, charger }: LiveState): Record<Color, FlowNode> {
  const gridW = meter?.gridW ?? null;
  const batteryW = meter?.batteryW ?? null;
  const battery = meter && !meter.noSoc ? `Battery ${formatPct(meter.batterySoc)}` : 'Battery';
  return {
    solar: { id: 'solar', label: 'Panels', note: '', watts: meter?.pvW ?? null },
    grid: { id: 'grid', label: 'Grid', note: direction(gridW, 'importing', 'exporting'), watts: gridW },
    house: { id: 'house', label: 'House', note: '', watts: meter ? -houseW : null },
    battery: { id: 'battery', label: battery, note: direction(batteryW, 'discharging', 'charging'), watts: batteryW },
    car: { id: 'car', label: 'Car', note: carNote(charger), watts: -charger.powerW },
  };
}

/** Night by the sun times; without a forecast, by the panels giving nothing. */
function sky({ at, meter, weather }: LiveState): Sky {
  const producing = (meter?.pvW ?? 0) >= IDLE_W;
  if (producing) return 'producing';
  const sun = sunOn(weather, at);
  const night = sun ? at < sun.sunrise || at >= sun.sunset : meter !== null;
  return night ? 'night' : 'dim';
}

export const scene = (state: LiveState): Scene => ({
  nodes: nodes(state),
  sky: sky(state),
  soc: state.meter?.noSoc ? null : (state.meter?.batterySoc ?? null),
  car: CAR[state.charger.status][0],
  stale: meterStale(state),
});

export const power = (watts: number | null) => (watts === null ? '—' : formatPower(Math.abs(watts)));

/** The scene in words, for screen readers. */
export function describe({ nodes: list, sky: now, stale }: Scene): string {
  const lines = Object.values(list).map((n) => `${n.label}: ${power(n.watts)} ${n.note}`.trim());
  if (now === 'night') lines.push('It is night');
  if (stale) lines.push('Inverter readings are old');
  return `${lines.join('. ')}.`;
}

/** 0 to 1 for a power between `from` and `to` watts. */
export const share = (watts: number | null, from = 0, to = 6000) =>
  clamp((Math.abs(watts ?? 0) - from) / (to - from), 0, 1);

/** How the particles of one line look: more power, faster, bigger and denser. */
export function particles(watts: number | null) {
  const active = watts !== null && Math.abs(watts) >= IDLE_W;
  const on = active ? 1 : 0;
  return {
    active,
    rate: 0.5 + 2.5 * share(watts, 0, 7000),
    width: 4 + 2 * share(watts),
    // one opacity per layer: each extra layer doubles the dots
    layers: [on, on * share(watts, 500, 2000), on * share(watts, 2500, 5000)],
  };
}

export type Point = [x: number, y: number];
export type Curve = [Point, Point, Point, Point];

/** A cubic path in the direction of travel, with its middle point and heading. */
export function along(curve: Curve, reverse: boolean) {
  const [a, b, c, d] = reverse ? [curve[3], curve[2], curve[1], curve[0]] : curve;
  const middle = (i: 0 | 1) => (a[i] + 3 * b[i] + 3 * c[i] + d[i]) / 8;
  const heading = (i: 0 | 1) => c[i] + d[i] - a[i] - b[i];
  return {
    d: `M${a}C${b} ${c} ${d}`,
    x: middle(0),
    y: middle(1),
    angle: (Math.atan2(heading(1), heading(0)) * 180) / Math.PI,
  };
}
