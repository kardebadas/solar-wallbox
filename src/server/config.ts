import { join, resolve } from 'node:path';
import { SETTING_RANGES } from '../shared/limits.ts';
import type { Settings } from '../shared/types.ts';
import type { StoredSource } from './contracts.ts';
import { defaultSource, MQTT_PROTOCOLS } from './meters/sourceRules.ts';
import { canonicalZone, DEFAULT_ID_TAG, ID_TAG_LENGTH, type SystemSeed } from './system.ts';

/** Saved on the first start where nothing is stored; from then on only Settings counts. */
export interface Seeds {
  source: StoredSource;
  system: SystemSeed;
  settings: Partial<Settings>;
}

export interface Config {
  demo: boolean;
  ocppPort: number;
  ocppPublicPort: number;      // as the wallbox reaches it, e.g. the host side of a container port
  httpPort: number;
  dataDir: string;             // absolute
  seeds: Seeds;
}

type Env = Record<string, string | undefined>;
interface Range { minimum: number; maximum: number; }

const PORT: Range = { minimum: 1, maximum: 65_535 };

/** An empty variable counts as unset: compose files pass those. */
const text = (env: Env, name: string): string | undefined => env[name]?.trim() || undefined;

function number(env: Env, name: string, fallback: number, { minimum, maximum }: Range): number {
  const raw = text(env, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be a number from ${minimum} to ${maximum}`);
  }
  return value;
}

function port(env: Env, name: string, fallback: number): number {
  const value = number(env, name, fallback, PORT);
  if (!Number.isInteger(value)) throw new Error(`${name} must be a whole number`);
  return value;
}

function mqttUrl(env: Env): string | null {
  const url = text(env, 'MQTT_URL');
  if (!url) return null;
  if (!MQTT_PROTOCOLS.includes(URL.parse(url)?.protocol ?? '')) {
    throw new Error(`MQTT_URL must start with one of ${MQTT_PROTOCOLS.join(' ')}`);
  }
  return url;
}

const list = (value: string | undefined): string[] =>
  (value ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);

function idTag(env: Env): string {
  const tag = text(env, 'ID_TAG') ?? DEFAULT_ID_TAG;
  if (tag.length > ID_TAG_LENGTH) throw new Error(`ID_TAG must be at most ${ID_TAG_LENGTH} characters`);
  return tag;
}

/** Without `TZ`, or with one that is not an IANA name, the zone the process already runs in. */
function timezone(env: Env): string {
  const running = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return canonicalZone(text(env, 'TZ')) ?? canonicalZone(running) ?? 'UTC';
}

function system(env: Env): SystemSeed {
  return {
    timezone: timezone(env),
    stationId: text(env, 'STATION_ID') ?? '',
    idTag: idTag(env),
    allowedHosts: list(env.ALLOWED_HOSTS),
    password: env.UI_PASSWORD ?? '',
  };
}

/** Empty when the environment names no place, so that a later start can still seed it. */
function location(env: Env): Partial<Settings> {
  if (!text(env, 'LATITUDE') && !text(env, 'LONGITUDE')) return {};
  const { latitude, longitude } = SETTING_RANGES;
  return { latitude: number(env, 'LATITUDE', 0, latitude), longitude: number(env, 'LONGITUDE', 0, longitude) };
}

export const dataDir = (env: Env): string => resolve(text(env, 'DATA_DIR') ?? './data');

/** Demo data never mixes with a real history. */
export const databasePath = (dir: string, demo: boolean): string => join(dir, demo ? 'demo.db' : 'solar-wallbox.db');

export function loadConfig(env: Env = process.env): Config {
  const ocppPort = port(env, 'OCPP_PORT', 8887);
  return {
    demo: text(env, 'DEMO') === '1',
    ocppPort,
    ocppPublicPort: port(env, 'OCPP_PUBLIC_PORT', ocppPort),
    httpPort: port(env, 'HTTP_PORT', 7070),
    dataDir: dataDir(env),
    seeds: {
      source: defaultSource(mqttUrl(env), text(env, 'MQTT_PREFIX') ?? 'solar'),
      system: system(env),
      settings: location(env),
    },
  };
}
