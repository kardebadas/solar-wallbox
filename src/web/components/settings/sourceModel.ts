import {
  METRICS, type Metric, type MetricSource, type SourceConfig, type SourceInput, type SourceView,
} from '../../../shared/source.ts';
import { formatPct, formatPower } from '../../format.ts';

export const METRIC_INFO: Record<Metric, { label: string; hint: string; required?: boolean }> = {
  pvW: { label: 'Panel power', hint: 'What the panels produce now, in watts.', required: true },
  gridW: {
    label: 'Grid power', required: true,
    hint: 'In watts: positive when buying from the grid, negative when sending to it. If it is the other way round, tick “Flip sign”.',
  },
  batteryW: {
    label: 'Battery power',
    hint: 'In watts: positive when the battery gives power, negative when it charges. Leave empty without a battery.',
  },
  batterySoc: { label: 'Battery level', hint: 'How full it is, 0 to 100 %. Leave empty without a battery.' },
};

export type Preset = 'ngen2mqtt' | 'mqtt' | 'http';
export const PRESETS: [Preset, string][] = [
  ['ngen2mqtt', 'ngen2mqtt bridge'], ['mqtt', 'Another MQTT source'], ['http', 'HTTP JSON (a web address with data)'],
];

const NGEN2MQTT: Record<Metric, string> = {
  pvW: 'solar/pv_power', gridW: 'solar/grid_power', batteryW: 'solar/battery_power', batterySoc: 'solar/battery_soc',
};

/** Fills in the type and the rows; the address and login stay as typed. */
export function applyPreset(draft: SourceInput, preset: Preset): SourceInput {
  const known = preset === 'ngen2mqtt';
  const row = (metric: Metric): MetricSource => ({ topic: known ? NGEN2MQTT[metric] : '', path: '', scale: 1, invert: false });
  return {
    ...draft,
    type: preset === 'http' ? 'http' : 'mqtt',
    statusTopic: known ? 'solar/status' : '',
    metrics: Object.fromEntries(METRICS.map((metric) => [metric, row(metric)])) as SourceConfig['metrics'],
  };
}

/** What is stored, ready to edit; no `password` means "keep it". */
export function toInput({ type, url, username, pollSeconds, statusTopic, metrics }: SourceView): SourceInput {
  return { type, url, username, pollSeconds, statusTopic, metrics };
}

/** The server reuses a stored password only for the same type, address and user. */
export const sameLogin = (a: SourceConfig, b: SourceConfig) =>
  a.type === b.type && a.url === b.url && a.username === b.username;

export const isMapped = ({ type, metrics }: SourceConfig, metric: Metric) =>
  (type === 'mqtt' ? metrics[metric].topic : metrics[metric].path) !== '';

const FLOW: Partial<Record<Metric, [positive: string, negative: string]>> = {
  gridW: ['bought from the grid', 'sent to the grid'],
  batteryW: ['coming out of the battery', 'going into the battery'],
};

/** A tested value in words, so a wrong sign or scale is easy to see. */
export function readingText(metric: Metric, value: number | null): string {
  if (value === null) return 'nothing received';
  if (metric === 'batterySoc') return formatPct(value);
  const words = FLOW[metric];
  if (!words || Math.round(value) === 0) return formatPower(value);
  return `${formatPower(Math.abs(value))} ${words[value > 0 ? 0 : 1]}`;
}
