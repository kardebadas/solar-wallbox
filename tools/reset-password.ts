/** `node tools/reset-password.ts`: removes a forgotten web password, also under a running server. */
import { databasePath, dataDir } from '../src/server/config.ts';
import { Store } from '../src/server/store/db.ts';
import { DEFAULT_SETTINGS } from '../src/server/store/settings.ts';
import { removePassword } from '../src/server/system.ts';

const store = new Store(databasePath(dataDir(process.env), process.env.DEMO === '1'), DEFAULT_SETTINGS);
try {
  console.log(removePassword(store) ? 'password removed' : 'nothing is stored yet, so there is no password to remove');
} finally {
  store.close();
}
