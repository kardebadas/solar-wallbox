import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ForecastStatus } from '../../shared/forecast.ts';
import type { Outlook } from '../../shared/outlook.ts';
import { addDays, startOfDay } from '../../shared/time.ts';
import type { Settings, Weather } from '../../shared/types.ts';
import type { ControlLoop } from '../control/loop.ts';
import { buildOutlook, HISTORY_DAYS } from '../outlook.ts';
import type { Store } from '../store/db.ts';
import type { SurplusReports } from '../surplus.ts';
import { mergeSettings, requestError, settingsSchema } from '../store/settings.ts';
import { requireKnownHost, requirePassword } from './guard.ts';
import { registerEvents } from './events.ts';
import { registerSetup, type SetupDeps } from './setup.ts';
import { registerSimulate, type Simulate } from './simulate.ts';

export interface ApiDeps extends SetupDeps {
  store: Store;
  loop: Pick<ControlLoop, 'state' | 'subscribe' | 'tick'>;
  weather: {
    current(): Weather | null;
    tiltedWm2(): ReadonlyMap<number, number>;
    pvW(): ReadonlyMap<number, number>;
    status(): ForecastStatus;
    refresh(): Promise<void>;
  };
  simulate: Simulate;
  surplus: SurplusReports;
  webRoot?: string;            // the built web app; skipped when the directory is missing
  now?: () => number;
}

const MAX_DAYS = 366;
const FORECAST_SETTINGS = [
  'latitude', 'longitude', 'panelTiltDeg', 'panelAzimuthDeg', 'pvPeakKw', 'forecastProvider', 'forecastContact',
] as const;

function daysOf(query: unknown): number {
  const { days = '1' } = query as { days?: unknown };
  const value = typeof days === 'string' && /^\d+$/.test(days) ? Number(days) : 0;
  if (value < 1 || value > MAX_DAYS) throw requestError(`days must be a whole number from 1 to ${MAX_DAYS}`);
  return value;
}

/** Ticks at once; a new location, panel or provider also needs a new forecast and another tick. */
function applySettings({ loop, weather }: ApiDeps, before: Settings, after: Settings): void {
  void loop.tick();
  if (FORECAST_SETTINGS.every((name) => before[name] === after[name])) return;
  weather
    .refresh()
    .then(() => loop.tick())
    .catch((error: unknown) => console.error('weather refresh after a settings change failed', error));
}

function outlook({ store, loop, weather }: ApiDeps, now: number): Outlook {
  return buildOutlook({
    now,
    settings: store.settings(),
    meter: loop.state().meter,
    samples: store.samples(startOfDay(addDays(now, -HISTORY_DAYS)), now + 1000),
    tiltedWm2: weather.tiltedWm2(),
    pvW: weather.pvW(),
  });
}

function registerData(app: FastifyInstance, deps: ApiDeps, now: () => number): void {
  const { store, loop } = deps;
  app.get('/api/state', async () => loop.state());
  app.get('/api/outlook', async () => outlook(deps, now()));
  app.get('/api/forecast/status', async () => deps.weather.status());
  app.get('/api/surplus', async () => deps.surplus(store.settings(), now()));
  app.get('/api/history', async (request) => store.history(daysOf(request.query), now()));
  app.get('/api/sessions', async (request) => store.sessions(daysOf(request.query), now()));
  app.put<{ Body: Partial<Settings> }>('/api/settings', { schema: { body: settingsSchema } }, async (request) => {
    const before = store.settings();
    const after = mergeSettings(before, request.body);
    store.saveSettings(after);
    applySettings(deps, before, after);
    return after;
  });
}

/** The whole HTTP side, ready for `listen`. */
export async function buildApp(deps: ApiDeps): Promise<FastifyInstance> {
  // Fastify's defaults would silently drop unknown keys and turn `null` into 0.
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  // JSON only: a cross-site form can post text/plain without a preflight.
  app.removeContentTypeParser('text/plain');
  requireKnownHost(app, () => deps.system.current().allowedHosts);
  requirePassword(app, () => deps.system.current().passwordHash);
  const now = deps.now ?? Date.now;
  registerData(app, deps, now);
  registerSetup(app, deps);
  registerEvents(app, deps.loop, () => deps.system.current().passwordHash);
  registerSimulate(app, { ...deps, now });
  if (deps.webRoot && existsSync(deps.webRoot)) await app.register(fastifyStatic, { root: deps.webRoot });
  return app;
}
