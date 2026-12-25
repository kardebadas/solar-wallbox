/** The live data source: stored, switched while running, and tried out before saving. */
import { setTimeout as sleep } from 'node:timers/promises';
import { METRICS, type SourceInput, type SourceTest, type SourceView } from '../../shared/source.ts';
import type { Feed, Meters, StoredSource } from '../contracts.ts';
import type { Store } from '../store/db.ts';
import { startHttpFeed } from './http.ts';
import { startMqttFeed } from './mqtt.ts';
import { mappedMetrics, resolveSource } from './sourceRules.ts';
import { toReading } from './values.ts';

const TEST_MS = 15_000;
const CHECK_MS = 100;

const IDLE: Feed = { known: () => ({}), failure: () => null, settled: () => true, close: async () => {} };

/** Never throws: a source that cannot start gives no readings. */
function openFeed(config: StoredSource): Feed {
  if (config.type === 'none') return IDLE;
  try {
    return config.type === 'mqtt' ? startMqttFeed(config) : startHttpFeed(config);
  } catch (error) {
    const { message } = error as Error;
    console.error(`source: could not start: ${message}`);
    return { ...IDLE, failure: () => message };
  }
}

export function feedMeters(config: StoredSource): Meters {
  const feed = openFeed(config);
  const wanted = mappedMetrics(config);
  return { read: () => toReading(feed.known(), wanted), close: () => feed.close() };
}

const closeQuietly = (closable: { close(): Promise<void> }): void =>
  void closable.close().catch((error: unknown) => console.error('source: closing failed', error));

/** Reads until every mapped value arrived or there is nothing to wait for. Saves nothing. */
async function testSource(config: StoredSource, limitMs: number): Promise<SourceTest> {
  const feed = openFeed(config);
  const missing = () => mappedMetrics(config).filter((metric) => !feed.known()[metric]);
  const end = Date.now() + limitMs;
  while (missing().length > 0 && !feed.settled() && Date.now() < end) await sleep(CHECK_MS);
  const known = feed.known();
  const names = missing();
  const error = names.length === 0 ? null : (feed.failure() ?? `No value received for ${names.join(', ')}`);
  closeQuietly(feed);
  const values = Object.fromEntries(METRICS.map((metric) => [metric, known[metric]?.value ?? null]));
  return { values: values as SourceTest['values'], error };
}

type ConfigStore = Pick<Store, 'readConfig' | 'writeConfig'>;

/** The stored source; on the first start the environment's one is saved. */
function loadSource(store: ConfigStore, seed: StoredSource): StoredSource {
  try {
    const stored = store.readConfig<StoredSource>('source');
    if (stored) return stored;
    store.writeConfig('source', seed);
  } catch {
    // Without the error: a parse error quotes the row, password and all.
    console.error('source: the stored settings cannot be read or written, using the environment');
  }
  return seed;
}

function view({ password, ...config }: StoredSource): SourceView {
  return { ...config, hasPassword: password !== '' };
}

export interface SourceOptions {
  store: ConfigStore;
  seed: StoredSource;
  demo?: Meters;       // demo mode ignores the source
  testMs?: number;
}

export type Sources = ReturnType<typeof startSources>;

export function startSources({ store, seed, demo, testMs = TEST_MS }: SourceOptions) {
  let current = loadSource(store, seed);
  let live = demo ?? feedMeters(current);
  return {
    read: () => live.read(),
    close: () => live.close(),
    view: () => view(current),
    apply(input: SourceInput): SourceView {
      const next = resolveSource(input, current);
      store.writeConfig('source', next);
      current = next;
      if (!demo) {
        closeQuietly(live);   // not awaited: a hanging broker must not hold the answer
        live = feedMeters(next);
      }
      return view(next);
    },
    test: (input: SourceInput) => testSource(resolveSource(input, current), testMs),
  };
}
