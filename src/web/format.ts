import type { SurplusDay, SurplusWindow } from '../shared/surplus.ts';
import { startOfDay } from '../shared/time.ts';
import type { ChargerStatus, Decision, Mode, Settings } from '../shared/types.ts';

const number = (digits: number) =>
  // signDisplay 'negative' drops the sign when a value rounds to zero, so -0.00002 shows "0", not "-0".
  new Intl.NumberFormat('en-GB', { maximumFractionDigits: digits, signDisplay: 'negative' });
const whole = number(0);
const oneDecimal = number(1);
const axis = number(3);

export const formatNumber = (value: number) => oneDecimal.format(value);
/** Chart axis labels: enough digits that neighbouring ticks of a small range stay distinct. */
export const formatTick = (value: number) => axis.format(value);
export const formatPower = (watts: number) =>
  Math.abs(watts) < 1000 ? `${whole.format(watts)} W` : `${oneDecimal.format(watts / 1000)} kW`;
export const formatEnergy = (kwh: number) => `${oneDecimal.format(kwh)} kWh`;
export const formatPct = (pct: number) => `${whole.format(pct)}%`;
export const formatAmps = (amps: number) => `${whole.format(amps)} A`;
export const formatTemp = (celsius: number) => `${whole.format(celsius)} °C`;

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: '2-digit' });
const month = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' });

export const formatTime = (at: number) => time.format(at);
export const formatDay = (at: number) => day.format(at);
export const formatWeekday = (at: number) => weekday.format(at);
export const formatMonth = (at: number) => month.format(at);
export const formatDateTime = (at: number) => `${day.format(at)} ${time.format(at)}`;

export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} min`;
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

const HOUR_MS = 3_600_000;
export const formatHours = (hours: number) => formatDuration(hours * HOUR_MS);

/** A moment near `now` in words: "14:30", "tomorrow 06:00" or "03/07 06:00". */
export function formatWhen(at: number, now: number): string {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / (24 * HOUR_MS));
  if (days === 0) return formatTime(at);
  return days === 1 ? `tomorrow ${formatTime(at)}` : formatDateTime(at);
}

const two = (n: number) => String(n).padStart(2, '0');
/** Minutes after midnight as "HH:MM", the form `<input type="time">` takes. */
export const formatClock = (minutes: number) => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
export const parseClock = (text: string) => {
  const [hours, minutes] = text.split(':').map(Number);
  return hours * 60 + minutes;
};

/** The grid charging window as "10:00–18:00", or null when there is none. */
export const gridWindow = ({ gridWindowStartMin: start, gridWindowEndMin: end }: Settings) =>
  start === end ? null : `${formatClock(start)}–${formatClock(end)}`;

const days = (count: number) => (count === 1 ? '1 day' : `${count} days`);

/** What Smart mode learned from the last days. */
export function explainSurplus(window: SurplusWindow): string {
  const { daysUsed, daysWithSurplus } = window;
  if (window.source === 'history') {
    const hours = `from ${formatClock(window.startMin)} to ${formatClock(window.endMin)}`;
    return `Smart charges ${hours}, learned from ${days(daysUsed)} (${daysWithSurplus} had surplus).`;
  }
  const why = daysUsed === 0
    ? 'No day of history to learn from yet'
    : `No surplus hours learned (${daysWithSurplus} of ${days(daysUsed)} had surplus)`;
  return `${why}: Smart waits until it measures surplus, and stops after 10 minutes without it.`;
}

/** One past day in words. */
export function describeDay({ productionStart, surplusStart, surplusEnd, pvKwh, houseKwh }: SurplusDay): string {
  const from = productionStart === null ? 'No production.' : `Producing from ${formatClock(productionStart)}.`;
  const surplus = surplusStart === null || surplusEnd === null
    ? 'No surplus.'
    : `Surplus (shaded) from ${formatClock(surplusStart)} to ${formatClock(surplusEnd)}.`;
  return `${from} ${surplus} ${formatEnergy(pvKwh)} produced, ${formatEnergy(houseKwh)} used by the house.`;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Which way the panels face, for an Open-Meteo azimuth: 0 = south, -90 = east, 90 = west. */
export const compass = (azimuthDeg: number) => COMPASS[Math.round((azimuthDeg + 180) / 45) % 8];

export const STATUS_LABEL: Record<ChargerStatus, string> = {
  offline: 'No connection to the charger',
  available: 'Free, no car',
  preparing: 'Car plugged in, waiting',
  charging: 'Charging',
  suspendedEV: 'Paused by the car',
  suspendedEVSE: 'Paused',
  finishing: 'Finishing',
  faulted: 'Charger fault',
  unavailable: 'Unavailable',
};

/** How the charge modes are named on screen; the API values stay off/solar/fast. */
export const MODES: Record<Mode, { label: string; explain: (settings: Settings) => string }> = {
  off: { label: 'Off', explain: () => 'The car does not charge.' },
  solar: {
    label: 'Smart',
    explain: (settings) => {
      const window = gridWindow(settings);
      const solar = `Charges in the hours that had solar surplus on recent days: at least ${formatAmps(settings.minCurrentA)}, rising and falling with the surplus.`;
      return window ? `${solar} From ${window}, at least ${formatAmps(settings.gridWindowA)}, sun or not.` : solar;
    },
  },
  fast: {
    label: 'Fast',
    explain: ({ maxCurrentA }) => `Charges at ${formatAmps(maxCurrentA)}, day or night, until the car is unplugged.`,
  },
};

type Explain = (decision: Decision, settings: Settings, amps: string) => string;

const REASONS: Record<Decision['reason'], Explain> = {
  off: () => 'Off mode: the wallbox gives the car no current, even while plugged in.',
  fast: (_, __, amps) => `Fast mode: ${amps}, wherever the energy comes from.`,
  night: (_, settings) => {
    const window = gridWindow(settings);
    const also = window ? ` and in the grid window (${window})` : '';
    return `It is night. In Smart mode the car only charges between sunrise and sunset${also}.`;
  },
  'waiting-surplus-hour': () =>
    'Waiting for the hours of the day that had solar surplus lately.',
  'waiting-surplus': (_, settings) =>
    `Waiting for enough solar surplus for ${formatAmps(settings.minCurrentA)} before charging.`,
  'grid-window': (_, settings, amps) => {
    const window = gridWindow(settings);
    const hours = window ? ` (${window})` : '';   // gone when it was just switched off
    return `Charging from the grid window${hours} at ${amps}, more if the sun gives it.`;
  },
  'no-data': (decision, _, amps) =>
    decision.currentA > 0
      ? `No recent inverter readings: staying at the minimum for safety (${amps}).`
      : 'No recent inverter readings: charging is paused.',
  'battery-low': (_, settings) =>
    `The house battery is below its reserve (${formatPct(settings.batteryFloorSoc)}). The car waits for it to recover.`,
  minimum: (_, __, amps) =>
    `Little sun: holding the ${amps} minimum. Any shortfall comes from the battery or the grid.`,
  surplus: (decision, _, amps) =>
    `${formatPower(decision.surplusW)} of solar surplus: the car gets ${amps}.`,
  probing: (_, __, amps) =>
    `The battery is full and the panels may be held back. Stepping up slowly to use more: ${amps}.`,
  'grid-limit': (decision, settings, amps) =>
    decision.currentA > 0
      ? `Reduced to ${amps} to stay within the grid limit (${formatPower(settings.importLimitW)}).`
      : 'The house is already at the grid limit: charging is paused.',
};

export const explainDecision = (decision: Decision, settings: Settings) =>
  REASONS[decision.reason](decision, settings, formatAmps(decision.currentA));
