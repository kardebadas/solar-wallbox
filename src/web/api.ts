import type { ForecastStatus } from '../shared/forecast.ts';
import type { Outlook } from '../shared/outlook.ts';
import type { SourceInput, SourceTest, SourceView } from '../shared/source.ts';
import type { SurplusReport } from '../shared/surplus.ts';
import type { SystemInput, SystemView } from '../shared/system.ts';
import type {
  HistoryBucket, LiveState, Session, Settings, SimulateRequest, SimulateResult,
} from '../shared/types.ts';

const PUT_TIMEOUT_MS = 10_000;
const TEST_TIMEOUT_MS = 25_000;   // the server reads for up to 15 s
const FORBIDDEN = 'the server does not accept this address (403). Open the app by its IP address, '
  + 'then add this name under Settings, Security';

/** A hanging save or test would leave its button disabled for ever. */
function timeLimit(path: string, method: string): AbortSignal | undefined {
  if (method === 'PUT') return AbortSignal.timeout(PUT_TIMEOUT_MS);
  return path === '/api/source/test' ? AbortSignal.timeout(TEST_TIMEOUT_MS) : undefined;
}

async function send(path: string, method: string, body: unknown): Promise<Response> {
  try {
    return await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeLimit(path, method),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('the server did not answer in time', { cause: error });
    }
    throw error;
  }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await send(path, method, body);
  if (response.status === 403) throw new Error(FORBIDDEN);
  if (!response.ok) {
    const detail: { message?: string } = await response.json().catch(() => ({}));
    throw new Error(detail.message ?? `the server answered ${response.status}`);
  }
  return response.json() as Promise<T>;
}

/** A live update from the event stream, or null (and a log line) if it is not one. */
export function parseLiveState(data: string): LiveState | null {
  try {
    const value = JSON.parse(data);
    const complete = ['at', 'settings', 'charger', 'decision'].every((key) => value?.[key] != null);
    if (complete) return value as LiveState;
  } catch (error) {
    console.warn('SSE: invalid JSON', error);
  }
  console.warn('SSE: message ignored', data.slice(0, 200));
  return null;
}

export const getState = () => request<LiveState>('/api/state');
export const getOutlook = () => request<Outlook>('/api/outlook');
export const getForecastStatus = () => request<ForecastStatus>('/api/forecast/status');
export const getSurplus = () => request<SurplusReport>('/api/surplus');
export const putSettings = (patch: Partial<Settings>) => request<Settings>('/api/settings', 'PUT', patch);
export const getHistory = (days: number) => request<HistoryBucket[]>(`/api/history?days=${days}`);
export const getSessions = (days: number) => request<Session[]>(`/api/sessions?days=${days}`);
export const postSimulate = (body: SimulateRequest) =>
  request<SimulateResult>('/api/simulate', 'POST', body);

export const getSource = () => request<SourceView>('/api/source');
export const putSource = (body: SourceInput) => request<SourceView>('/api/source', 'PUT', body);
export const testSource = (body: SourceInput) => request<SourceTest>('/api/source/test', 'POST', body);
export const getInfo = () => request<{ ocppPort: number; stationId: string | null }>('/api/info');
export const getSystem = () => request<SystemView>('/api/system');

/** These are saved as one block: what a page does not show is read back first. */
export async function saveSystem(patch: Partial<SystemInput>): Promise<SystemView> {
  const { timezone, stationId, idTag, allowedHosts } = await getSystem();
  return request<SystemView>('/api/system', 'PUT', { timezone, stationId, idTag, allowedHosts, ...patch });
}
