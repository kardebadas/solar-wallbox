/** The weather the app knows: sun times computed here, plus the forecast of the chosen provider. */
import type { ForecastProvider, ForecastStatus } from '../../shared/forecast.ts';
import { addDays, startOfDay } from '../../shared/time.ts';
import type { Settings, Weather } from '../../shared/types.ts';
import type { Forecast, ForecastRequest, Provider } from './forecast.ts';
import { forecastSolar } from './forecastSolar.ts';
import { metNorway } from './metNorway.ts';
import { openMeteo } from './openMeteo.ts';
import { sunTimes } from './sun.ts';

const HOUR_MS = 3_600_000;
const RETRY_MS = 600_000;
const CHECK_MS = 60_000;
const TIMEOUT_MS = 10_000;

const PROVIDERS: Record<ForecastProvider, Provider> = {
  'open-meteo': openMeteo, 'met-norway': metNorway, 'forecast-solar': forecastSolar,
};

/** What one request was answered, and when it may be asked again. */
interface Answer { until: number; json?: unknown; lastModified?: string; forecast?: Forecast; error?: string; }

interface Shown { provider: ForecastProvider; place: string; forecast: Forecast; }

// Nobody lives at 0,0: it means "not set yet", and a forecast or sun times for it would be fake.
const unset = ({ latitude, longitude }: Settings) => latitude === 0 && longitude === 0;

async function body(response: Response): Promise<unknown> {
  const json = await response.json().catch(() => null);
  if (response.ok) return json;
  const { message, reason } = (json ?? {}) as { message?: { text?: unknown }; reason?: unknown };
  const detail = message?.text ?? reason;
  throw new Error(`HTTP ${response.status}${typeof detail === 'string' ? `: ${detail}` : ''}`);
}

/** One request. A failure keeps what was known and puts the next try off. */
async function ask(
  { url, headers }: ForecastRequest, last: Answer | undefined, parse: (json: unknown, now: number) => Forecast,
): Promise<Answer> {
  try {
    const sent = new Headers(headers);
    if (last?.lastModified) sent.set('if-modified-since', last.lastModified);
    const response = await fetch(url, { headers: sent, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const json = response.status === 304 && last ? last.json : await body(response);
    const now = Date.now();
    const expires = Date.parse(response.headers.get('expires') ?? '') || 0;
    const lastModified = response.headers.get('last-modified') ?? last?.lastModified;
    return { json, lastModified, forecast: parse(json, now), until: Math.max(now + HOUR_MS, expires) };
  } catch (error) {
    const { message } = error as Error;
    console.warn(`weather: keeping the last forecast: ${message}`);
    return { ...last, error: message, until: Date.now() + RETRY_MS };
  }
}

/** What the provider says for these settings: asked when due, else read again from what it said. */
async function answered(answers: Map<string, Answer>, settings: Settings): Promise<Answer> {
  const { request, parse } = PROVIDERS[settings.forecastProvider];
  const wanted = request(settings);
  const key = JSON.stringify(wanted);
  const last = answers.get(key);
  if (!last || Date.now() >= last.until) {
    const next = await ask(wanted, last, (json, now) => parse(json, now, settings));
    answers.set(key, next);
    return next;
  }
  // Not every setting the parsing uses (MET Norway: the panel angles) is part of the request.
  if (last.forecast) last.forecast = parse(last.json, last.forecast.fetchedAt, settings);
  return last;
}

/** A provider may start at the current hour: what it said earlier about today, for this place, stays. */
function keepToday(before: Shown | null, settings: Settings, next: Forecast): Shown {
  const { forecastProvider: provider, latitude, longitude, panelTiltDeg, panelAzimuthDeg } = settings;
  const place = [latitude, longitude, panelTiltDeg, panelAzimuthDeg].join();
  if (before?.place !== place) return { provider, place, forecast: next };
  const today = startOfDay(Date.now());
  const earlier = [...before.forecast.tiltedWm2].filter(([at]) => at >= today);
  return { provider, place, forecast: { ...next, tiltedWm2: new Map([...earlier, ...next.tiltedWm2]) } };
}

function weatherNow(settings: Settings, shown: Shown | null): Weather {
  const today = startOfDay(Date.now());
  const forecast = shown?.forecast;
  return {
    provider: shown?.provider ?? settings.forecastProvider,
    fetchedAt: forecast?.fetchedAt ?? null,
    days: [-1, 0, 1, 2].map((ahead) => sunTimes(settings, addDays(today, ahead))),
    hours: forecast?.hours ?? [],
    temperatureC: forecast?.temperatureC ?? null,
    cloudPct: forecast?.cloudPct ?? null,
  };
}

export function startWeather(site: () => Settings) {
  const answers = new Map<string, Answer>();   // by request, so none is repeated before its time
  let shown: Shown | null = null;
  let failure: string | null = null;

  async function update(): Promise<void> {
    const settings = site();
    const provider = settings.forecastProvider;
    if (shown && (shown.provider !== provider || unset(settings))) shown = null;
    if (unset(settings)) {
      failure = 'set your location first';
      return;
    }
    try {
      const answer = await answered(answers, settings);
      failure = answer.error ?? null;
      if (answer.forecast) shown = keepToday(shown, settings, answer.forecast);
    } catch (error) {
      failure = (error as Error).message;
    }
  }

  // One at a time: a settings change during a request is looked at right after it.
  let queue = Promise.resolve();
  const refresh = (): Promise<void> => {
    queue = queue.then(update).catch((error: unknown) => console.error('weather update failed', error));
    return queue;
  };
  // Every minute; only what is due is requested.
  const timer = setInterval(() => void refresh(), CHECK_MS);
  void refresh();
  return {
    current: (): Weather | null => (unset(site()) ? null : weatherNow(site(), shown)),
    tiltedWm2: (): ReadonlyMap<number, number> => shown?.forecast.tiltedWm2 ?? new Map(),
    pvW: (): ReadonlyMap<number, number> => shown?.forecast.pvW ?? new Map(),
    status(): ForecastStatus {
      const provider = site().forecastProvider;
      const fetchedAt = shown?.provider === provider ? shown.forecast.fetchedAt : null;
      return { provider, fetchedAt, error: failure };
    },
    refresh,
    close: () => clearInterval(timer),
  };
}
