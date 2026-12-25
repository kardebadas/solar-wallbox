/** The routes that configure the installation: data source, system settings, information. */
import type { FastifyInstance } from 'fastify';
import type { SourceInput } from '../../shared/source.ts';
import type { SystemInput } from '../../shared/system.ts';
import type { ControlLoop } from '../control/loop.ts';
import type { Sources } from '../meters/source.ts';
import { sourceSchema } from '../meters/sourceRules.ts';
import { systemSchema, type StoredSystem, type System } from '../system.ts';
import { HEALTH_PATH, hostName } from './guard.ts';

export interface SetupDeps {
  sources: Pick<Sources, 'view' | 'apply' | 'test'>;
  system: System;
  charger: { identify(station: StoredSystem): void; connectedId(): string | null };
  ocppPort: number;       // the one the wallbox dials
  loop: Pick<ControlLoop, 'tick'>;
}

function registerSource(app: FastifyInstance, { sources }: SetupDeps): void {
  const options = { schema: { body: sourceSchema } };
  app.get('/api/source', async () => sources.view());
  app.put<{ Body: SourceInput }>('/api/source', options, async (request) => sources.apply(request.body));
  app.post<{ Body: SourceInput }>('/api/source/test', options, async (request) => sources.test(request.body));
}

function registerSystem(app: FastifyInstance, { system, charger, loop }: SetupDeps): void {
  app.get('/api/system', async () => system.view());
  app.put<{ Body: SystemInput }>('/api/system', { schema: { body: systemSchema } }, async (request) => {
    const view = system.update(request.body, hostName(request.headers.host));
    charger.identify(system.current());
    void loop.tick();
    return view;
  });
}

export function registerSetup(app: FastifyInstance, deps: SetupDeps): void {
  app.get(HEALTH_PATH, async () => ({ ok: true }));
  app.get('/api/info', async () => ({ ocppPort: deps.ocppPort, stationId: deps.charger.connectedId() }));
  registerSource(app, deps);
  registerSystem(app, deps);
}
