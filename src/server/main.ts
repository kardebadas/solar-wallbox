/** Wiring only: builds the parts, connects them and shuts them down in order. */
import { join } from 'node:path';
import { sunOn } from '../shared/time.ts';
import type { Settings } from '../shared/types.ts';
import { buildApp } from './api/routes.ts';
import { startOcppCharger } from './charger/ocpp.ts';
import { databasePath, loadConfig } from './config.ts';
import { decide, houseW } from './control/decide.ts';
import { ControlLoop } from './control/loop.ts';
import { startDemoMeters } from './meters/demo.ts';
import { startSources } from './meters/source.ts';
import { simulate } from './sim/simulate.ts';
import { Store } from './store/db.ts';
import { DEFAULT_SETTINGS } from './store/settings.ts';
import { surplusReports } from './surplus.ts';
import { startSystem } from './system.ts';
import { startWeather } from './weather/service.ts';

const WEB_ROOT = join(import.meta.dirname, '../../dist/web');

const config = loadConfig();
const store = new Store(databasePath(config.dataDir, config.demo), DEFAULT_SETTINGS);
store.seedSettings(config.seeds.settings);
const system = startSystem(store, config.seeds.system);   // sets the time zone
const weather = startWeather(() => store.settings());
const { stationId, idTag } = system.current();
const charger = await startOcppCharger({ port: config.ocppPort, stationId: stationId || undefined, idTag, sessions: store });
const demo = config.demo
  ? startDemoMeters({ charger: charger.state, sun: () => sunOn(weather.current(), Date.now()) })
  : undefined;
const sources = startSources({ store, seed: config.seeds.source, demo });
const surplus = surplusReports(store);
const learned = (settings: Settings, at: number) => surplus(settings, at).window;
const loop = new ControlLoop({ meters: sources, charger, store, weather, decide, houseW, learned });
const app = await buildApp({
  store, loop, weather, simulate, surplus,
  sources, system, charger, ocppPort: config.ocppPublicPort, webRoot: WEB_ROOT,
});
await app.listen({ port: config.httpPort, host: '0.0.0.0' });
loop.start();
console.log(`solar-wallbox: web on port ${config.httpPort}, OCPP on port ${charger.port}${config.demo ? ' (demo)' : ''}`);

let stopping = false;

/** 0 A first, while the charger is still connected; the store last, after its writers. */
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`solar-wallbox: ${signal}, stopping`);
  await loop.stop();
  await charger.close();
  await app.close();
  await sources.close();
  weather.close();
  store.close();
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    shutdown(signal).then(
      () => process.exit(0),
      (error: unknown) => {
        console.error('solar-wallbox: shutdown failed', error);
        process.exit(1);
      },
    );
  });
}
