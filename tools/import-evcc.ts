/** `node tools/import-evcc.ts <path to evcc.db>`: copies evcc's history into our database. */
import { databasePath, dataDir } from '../src/server/config.ts';
import { Store } from '../src/server/store/db.ts';
import { importEvcc } from '../src/server/store/evcc.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';

const source = process.argv[2];
if (!source) {
  console.error('usage: node tools/import-evcc.ts <path to evcc.db>');
  process.exit(2);
}
const store = new Store(databasePath(dataDir(process.env), process.env.DEMO === '1'), DEFAULT_SETTINGS);
try {
  const added = importEvcc(source, store, Date.now());
  console.log(`added ${added} rows. Restart solar-wallbox so that Smart mode learns from them.`);
} finally {
  store.close();
}
