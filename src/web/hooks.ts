import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LiveState, Settings } from '../shared/types.ts';
import { getOutlook, getState, getSurplus, parseLiveState, putSettings } from './api.ts';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface Received { state: LiveState; receivedAt: number; }

function subscribe(onState: (s: LiveState) => void, onConnected: (c: boolean) => void) {
  let source: EventSource;
  let retry: ReturnType<typeof setTimeout>;
  const open = () => {
    source = new EventSource('/api/events');
    source.onopen = () => onConnected(true);
    source.onmessage = (event) => {
      const state = parseLiveState(event.data);
      if (state) onState(state);
    };
    source.onerror = () => {
      onConnected(false);
      // The browser gives up after a non-200 answer; try again ourselves.
      if (source.readyState === EventSource.CLOSED) retry = setTimeout(open, 5000);
    };
  };
  open();
  return () => {
    clearTimeout(retry);
    source.close();
  };
}

export function useLive() {
  const [live, setLive] = useState<Received | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);

  const receive = (state: LiveState) =>
    setLive((old) => (old && old.state.at > state.at ? old : { state, receivedAt: Date.now() }));

  useEffect(() => {
    getState().then(receive, (e: unknown) => setError(message(e)));
    return subscribe(receive, setConnected);
  }, []);

  // An event sent before the save can arrive after its answer: ask for the state again.
  const applySettings = (settings: Settings) => {
    setLive((old) => old && { ...old, state: { ...old.state, settings } });
    getState().then(receive, (e: unknown) => console.warn('State not read after saving', e));
  };

  return { live, error, connected, applySettings };
}

/** One button's request: waiting, done, or why it failed. */
export function useAction() {
  const [status, setStatus] = useState<{ pending?: boolean; saved?: boolean; error?: string }>({});

  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    setStatus({ pending: true });
    try {
      const result = await action();
      setStatus({ saved: true });
      return result;
    } catch (error) {
      setStatus({ error: message(error) });
      return null;
    }
  }
  /** After an edit, "Saved" is no longer true. */
  const reset = () => setStatus((old) => (old.pending ? old : {}));
  return { ...status, run, reset };
}

/** Sends a settings change and reports only what the server answered. */
export function useSave(apply: (settings: Settings) => void) {
  const { run, ...status } = useAction();
  const save = (patch: Partial<Settings>) => run(async () => {
    const settings = await putSettings(patch);
    apply(settings);
    return settings;
  });
  return { ...status, save };
}

/** Loads again when `key` changes; keeps the previous data while loading. */
export function useRequest<T>(load: () => Promise<T>, key: unknown) {
  const [result, setResult] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });

  useEffect(() => {
    let current = true;
    setResult((old) => ({ data: old.data, loading: true }));
    load().then(
      (data) => current && setResult({ data, loading: false }),
      (error: unknown) => current && setResult({ error: message(error), loading: false }),
    );
    return () => {
      current = false;
    };
  }, [key]);

  return result;
}

export function useNow(everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Read again every minute and after a settings change. */
function usePolled<T>(load: () => Promise<T>, settings: Settings) {
  const now = useNow(60_000);
  return { now, ...useRequest(load, `${now} ${JSON.stringify(settings)}`) };
}

export const useOutlook = (settings: Settings) => usePolled(getOutlook, settings);
export const useSurplus = (settings: Settings) => usePolled(getSurplus, settings);

const onHashChange = (notify: () => void) => {
  addEventListener('hashchange', notify);
  return () => removeEventListener('hashchange', notify);
};

export const useHash = () => useSyncExternalStore(onHashChange, () => location.hash);
