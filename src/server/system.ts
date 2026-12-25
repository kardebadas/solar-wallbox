/** What used to be environment variables: stored, changed in the UI, applied without a restart. */
import type { SystemInput, SystemView } from '../shared/system.ts';
import { isKnownHost } from './api/guard.ts';
import { hashPassword } from './password.ts';
import type { Store } from './store/db.ts';
import { requestError } from './store/settings.ts';

export const DEFAULT_ID_TAG = 'solar-wallbox';
export const ID_TAG_LENGTH = 20;      // OCPP 1.6 CiString20

export interface StoredSystem {
  timezone: string;
  stationId: string;
  idTag: string;
  allowedHosts: string[];
  passwordHash: string;   // '' = no password
}

export type SystemSeed = Omit<StoredSystem, 'passwordHash'> & { password: string };

type ConfigStore = Pick<Store, 'readConfig' | 'writeConfig'>;

const text = (maxLength: number) => ({ type: 'string', maxLength }) as const;

/** JSON schema of a `SystemInput`. */
export const systemSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['timezone', 'stationId', 'idTag', 'allowedHosts'],
  properties: {
    timezone: text(64), stationId: text(255), idTag: text(ID_TAG_LENGTH), password: text(1024),
    allowedHosts: { type: 'array', maxItems: 50, items: { type: 'string', maxLength: 253, pattern: '^[A-Za-z0-9_.-]+$' } },
  },
} as const;

/** The IANA name as `Intl` spells it; null for anything it does not know (offsets included). */
export function canonicalZone(name: string | undefined): string | null {
  if (!name || !/^[A-Za-z]/.test(name)) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function view({ passwordHash, ...system }: StoredSystem): SystemView {
  return { ...system, hasPassword: passwordHash !== '' };
}

function seedSystem(store: ConfigStore, { password, ...seed }: SystemSeed): void {
  if (store.readConfig('system')) return;
  store.writeConfig('system', { ...seed, passwordHash: password ? hashPassword(password) : '' });
}

function changed(before: StoredSystem, input: SystemInput): StoredSystem {
  const timezone = canonicalZone(input.timezone);
  if (!timezone) throw requestError('unknown time zone; use a name such as Europe/London');
  const { password } = input;
  const hash = () => (password ? hashPassword(password) : '');
  return {
    timezone,
    stationId: input.stationId.trim(),
    idTag: input.idTag.trim() || DEFAULT_ID_TAG,
    allowedHosts: input.allowedHosts.map((host) => host.toLowerCase()),
    passwordHash: password === undefined ? before.passwordHash : hash(),
  };
}

export type System = ReturnType<typeof startSystem>;

/** Sets the process time zone, so it must run before anything works with local time. */
export function startSystem(store: ConfigStore, seed: SystemSeed) {
  seedSystem(store, seed);
  // Read every time: `tools/reset-password.ts` changes the row under a running server.
  const current = () => store.readConfig<StoredSystem>('system')!;
  process.env.TZ = current().timezone;
  return {
    current,
    view: () => view(current()),
    /** `host` is the name the change came in on: it must stay accepted. */
    update(input: SystemInput, host: string): SystemView {
      const next = changed(current(), input);
      if (!isKnownHost(host, next.allowedHosts)) {
        throw requestError(`these host names would refuse "${host}", the address you are using now`);
      }
      store.writeConfig('system', next);
      process.env.TZ = next.timezone;
      return view(next);
    },
  };
}

/** False when nothing is stored yet. */
export function removePassword(store: ConfigStore): boolean {
  const system = store.readConfig<StoredSystem>('system');
  if (!system) return false;
  store.writeConfig('system', { ...system, passwordHash: '' });
  return true;
}
