import type { FastifyInstance } from 'fastify';
import type { SurplusWindow } from '../../shared/surplus.ts';
import type {
  LiveState, Sample, Settings, SimulateRequest, SimulateResult, SunTimes, Weather,
} from '../../shared/types.ts';
import { addDays, startOfDay, sunOn } from '../../shared/time.ts';
import type { Store } from '../store/db.ts';
import type { SurplusReports } from '../surplus.ts';
import { mergeSettings, requestError, settingsSchema } from '../store/settings.ts';

export type Simulate = (
  request: SimulateRequest,
  base: { settings: Settings; sun: SunTimes; recorded?: Sample[]; learned?: SurplusWindow },
) => SimulateResult;

export interface SimulateDeps {
  store: Pick<Store, 'settings' | 'samples'>;
  weather: { current(): Weather | null };
  simulate: Simulate;
  surplus: SurplusReports;
  loop: { state(): Pick<LiveState, 'meter'> };
  now: () => number;
}

const bodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['scenario'],
  properties: {
    scenario: { type: 'string', enum: ['sunny', 'cloudy', 'variable', 'recorded'] },
    date: { type: 'string', format: 'date' },
    startSoc: { type: 'number', minimum: 0, maximum: 100 },
    settings: settingsSchema,
  },
} as const;

// Only while the location is not set.
const FALLBACK_HOURS = { sunrise: 7.5, sunset: 18.5 };

/** Sun times for `day` (local midnight), borrowing today's clock times for days not in the forecast. */
function sunForDay(weather: Weather | null, now: number, day: number): SunTimes {
  const known = sunOn(weather, day) ?? sunOn(weather, now);
  const at = (event: keyof SunTimes) =>
    day + (known ? known[event] - startOfDay(known.sunrise) : FALLBACK_HOURS[event] * 3_600_000);
  return { sunrise: at('sunrise'), sunset: at('sunset') };
}

function recordedDay(store: SimulateDeps['store'], date: string | undefined, day: number): Sample[] {
  if (!date) throw requestError('the recorded scenario needs a date');
  const samples = store.samples(day, addDays(day, 1));
  if (samples.length === 0) throw requestError(`nothing recorded on ${date}`, 404);
  return samples;
}

export function registerSimulate(app: FastifyInstance, deps: SimulateDeps): void {
  app.post<{ Body: SimulateRequest }>('/api/simulate', { schema: { body: bodySchema } }, async (request) => {
    const { body } = request;
    const settings = deps.store.settings();
    const merged = mergeSettings(settings, body.settings ?? {}); // rejects overrides that contradict each other
    const now = deps.now();
    const day = body.date ? new Date(`${body.date}T00:00`).getTime() : startOfDay(now);
    const recorded = body.scenario === 'recorded' ? recordedDay(deps.store, body.date, day) : undefined;
    const sun = sunForDay(deps.weather.current(), now, day);
    const learned = deps.surplus(merged, now).window;
    // As in control: without a state of charge there is no minimum level.
    const overrides = deps.loop.state().meter?.noSoc ? { ...body.settings, batteryFloorSoc: 0 } : body.settings;
    return deps.simulate({ ...body, settings: overrides }, { settings, sun, recorded, learned });
  });
}
