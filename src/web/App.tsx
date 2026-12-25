import { useEffect } from 'react';
import { METER_STALE_MS } from '../shared/limits.ts';
import { Forecast } from './components/Forecast.tsx';
import { History } from './components/History.tsx';
import { MONITOR, Nav } from './components/Nav.tsx';
import { Now } from './components/Now.tsx';
import type { PageProps } from './components/settings/categories.tsx';
import { SettingsPage } from './components/settings/SettingsPage.tsx';
import { Simulation } from './components/Simulation.tsx';
import { Notice } from './components/ui.tsx';
import { formatTime } from './format.ts';
import { useHash, useLive, useNow } from './hooks.ts';

function Connection({ connected, receivedAt, at }: { connected: boolean; receivedAt: number; at: number }) {
  const now = useNow();
  if (!connected) {
    return <Notice tone="warning">Connection to the server lost. Values from {formatTime(at)}; reconnecting.</Notice>;
  }
  if (now - receivedAt <= METER_STALE_MS) return null;
  return <Notice tone="warning">No updates since {formatTime(at)}.</Notice>;
}

/** The known page for an address; anything else is Now. */
function currentPage(hash: string): string {
  if (hash === '#settings' || hash.startsWith('#settings/')) return hash;
  return MONITOR.some(([known]) => known === hash) ? hash : '#now';
}

function Page({ current, state, onSettings }: PageProps & { current: string }) {
  if (current === '#forecast') return <Forecast settings={state.settings} />;
  if (current === '#history') return <History />;
  if (current === '#simulation') return <Simulation settings={state.settings} />;
  if (current.startsWith('#settings')) {
    return <SettingsPage id={current.split('/')[1]} state={state} onSettings={onSettings} />;
  }
  return <Now state={state} onSettings={onSettings} />;
}

export function App() {
  const { live, error, connected, applySettings } = useLive();
  const current = currentPage(useHash());
  // A page opens at its top, not where the last one was scrolled to.
  // Braces: newer Chrome returns a promise from scrollTo, which React would call as a clean-up.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current]);
  return (
    <>
      <header>
        <h1>Solar Wallbox</h1>
        <Nav current={current} />
      </header>
      <main>
        {live ? (
          <>
            <Connection connected={connected} receivedAt={live.receivedAt} at={live.state.at} />
            <Page current={current} state={live.state} onSettings={applySettings} />
          </>
        ) : error ? (
          <Notice tone="error">Cannot reach the server: {error}. Still trying.</Notice>
        ) : (
          <Notice>Connecting to the server…</Notice>
        )}
      </main>
    </>
  );
}
