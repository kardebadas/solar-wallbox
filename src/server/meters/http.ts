/** Polls a URL that answers JSON. A failed poll only lets the readings age. */
import { METRICS } from '../../shared/source.ts';
import type { Feed, Known, StoredSource } from '../contracts.ts';
import { readValue, valueAt } from './values.ts';

const TIMEOUT_MS = 5000;
const MAX_BYTES = 1_000_000;

function authorization({ username, password }: StoredSource): Record<string, string> {
  if (username) return { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` };
  return password ? { authorization: `Bearer ${password}` } : {};
}

async function body(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('the answer is over 1 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

async function getJson(config: StoredSource, closed: AbortSignal): Promise<unknown> {
  const signal = AbortSignal.any([closed, AbortSignal.timeout(TIMEOUT_MS)]);
  const response = await fetch(config.url, { headers: authorization(config), redirect: 'error', signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  const text = await body(response);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('the answer is not JSON');   // the parser's own message quotes the answer
  }
}

function receive(known: Known, json: unknown, config: StoredSource): Known {
  const next = { ...known };
  const at = Date.now();
  for (const metric of METRICS) {
    const source = config.metrics[metric];
    if (source.path === '') continue;
    const value = readValue(metric, valueAt(json, source.path), source);
    if (value !== null) next[metric] = { value, at };
  }
  return next;
}

/** `fetch` says only "fetch failed"; the reason is in the cause. */
function reason(error: unknown): string {
  const { message, cause } = error as Error & { cause?: { message?: string; code?: string } };
  return cause?.message || cause?.code || message;
}

export function startHttpFeed(config: StoredSource): Feed {
  const closer = new AbortController();
  let known: Known = {};
  let failure: string | null = null;
  let polled = false;
  let timer: NodeJS.Timeout | undefined;
  const note = (message: string | null) => {
    if (message !== null && message !== failure) console.error(`http source: ${message}`);  // once, not every poll
    failure = message;
  };
  // The next poll is planned after this one ends, so a slow server is never asked twice at once.
  const poll = async (): Promise<void> => {
    try {
      known = receive(known, await getJson(config, closer.signal), config);
      note(null);
    } catch (error) {
      if (!closer.signal.aborted) note(reason(error));
    }
    polled = true;
    if (!closer.signal.aborted) timer = setTimeout(() => void poll(), config.pollSeconds * 1000);
  };
  void poll();
  return {
    known: () => known,
    failure: () => failure,
    settled: () => polled,
    close: async () => {
      closer.abort();
      clearTimeout(timer);
    },
  };
}
