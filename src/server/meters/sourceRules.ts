/** What a data source may look like: the request schema, the cross-field checks and the first one. */
import { METRICS, type Metric, type SourceConfig, type SourceInput } from '../../shared/source.ts';
import type { StoredSource } from '../contracts.ts';
import { requestError } from '../store/settings.ts';

export const MQTT_PROTOCOLS = ['mqtt:', 'mqtts:', 'tcp:', 'ws:', 'wss:'];
const HTTP_PROTOCOLS = ['http:', 'https:'];
const REQUIRED: readonly Metric[] = ['pvW', 'gridW'];
const DEFAULT_POLL_S = 10;

const text = (maxLength: number) => ({ type: 'string', maxLength }) as const;

const metricSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['topic', 'path', 'scale', 'invert'],
  properties: {
    topic: text(512), path: text(512),
    scale: { type: 'number', exclusiveMinimum: 0, maximum: 1e9 },
    invert: { type: 'boolean' },
  },
} as const;

/** JSON schema of a `SourceInput`. */
export const sourceSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'url', 'username', 'pollSeconds', 'statusTopic', 'metrics'],
  properties: {
    type: { type: 'string', enum: ['none', 'mqtt', 'http'] },
    url: text(2048), username: text(256), password: text(1024), statusTopic: text(512),
    pollSeconds: { type: 'integer', minimum: 2, maximum: 60 },
    metrics: {
      type: 'object',
      additionalProperties: false,
      required: METRICS,
      properties: Object.fromEntries(METRICS.map((metric) => [metric, metricSchema])),
    },
  },
} as const;

/** The metrics that are read: those with a topic (MQTT) or a path (HTTP). */
export function mappedMetrics({ type, metrics }: SourceConfig): Metric[] {
  if (type === 'none') return [];
  const field = type === 'mqtt' ? 'topic' : 'path';
  return METRICS.filter((metric) => metrics[metric][field] !== '');
}

function checkUrl(url: string, protocols: string[]): void {
  const parsed = URL.parse(url);
  if (!parsed || !parsed.hostname || !protocols.includes(parsed.protocol)) {
    throw requestError(`the address must start with one of ${protocols.join(' ')} and name a host`);
  }
  if (parsed.username || parsed.password) {
    throw requestError('put the user name and password in their own fields, not in the address');
  }
}

function checkMqtt({ url, username, password, statusTopic, metrics }: StoredSource): void {
  checkUrl(url, MQTT_PROTOCOLS);
  const topics = [...METRICS.map((metric) => metrics[metric].topic), statusTopic];
  if (topics.some((topic) => /[#+\0]/.test(topic))) throw requestError('topics cannot have wildcards (# or +)');
  if (password && !username) throw requestError('MQTT needs a user name with a password');
}

function checkHttp({ url, username, password }: StoredSource): void {
  checkUrl(url, HTTP_PROTOCOLS);
  // It goes into a header as it is.
  if (!username && !/^[\x20-\x7e]*$/.test(password)) throw requestError('the token must be plain ASCII');
}

function check(config: StoredSource): void {
  if (config.type === 'none') return;
  if (config.type === 'mqtt') checkMqtt(config);
  else checkHttp(config);
  const mapped = mappedMetrics(config);
  const missing = REQUIRED.filter((metric) => !mapped.includes(metric));
  if (missing.length > 0) throw requestError(`${missing.join(' and ')} must be mapped`);
}

/** The input made whole and checked. The stored password never follows to another server or login. */
export function resolveSource(input: SourceInput, current: StoredSource): StoredSource {
  const same = (['type', 'url', 'username'] as const).every((name) => input[name] === current[name]);
  const password = input.password ?? (same ? current.password : '');
  const config = { ...input, password };
  check(config);
  return config;
}

/** `mqtt://user:secret@host` → the address without them: it is shown, they are not. */
function splitCredentials(address: string): Pick<StoredSource, 'url' | 'username' | 'password'> {
  const url = URL.parse(address);
  if (!url?.username && !url?.password) return { url: address, username: '', password: '' };
  const [username, password] = [url.username, url.password].map(decodeURIComponent);
  url.username = '';
  url.password = '';
  return { url: url.href, username, password };
}

/** The source `MQTT_URL` and `MQTT_PREFIX` describe; `none` without a URL. */
export function defaultSource(mqttUrl: string | null, prefix: string): StoredSource {
  const metric = (name: string) => ({ topic: `${prefix}/${name}`, path: '', scale: 1, invert: false });
  return {
    type: mqttUrl ? 'mqtt' : 'none',
    ...splitCredentials(mqttUrl ?? ''),
    pollSeconds: DEFAULT_POLL_S,
    statusTopic: `${prefix}/status`,
    metrics: {
      pvW: metric('pv_power'),
      gridW: metric('grid_power'),
      batteryW: metric('battery_power'),
      batterySoc: metric('battery_soc'),
    },
  };
}
