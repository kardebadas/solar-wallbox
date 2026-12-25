import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const KEY_BYTES = 32;
const derive = promisify<string, Buffer, number, Buffer>(scrypt);
const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, KEY_BYTES).toString('hex')}`;
}

/**
 * scrypt is slow on purpose and every request carries the password, so the last one that passed
 * is remembered, in memory only.
 * ponytail: wrong passwords are not rate limited; add a delay if the UI is ever exposed.
 */
export function passwordChecker(): (password: string, hash: string) => Promise<boolean> {
  let good: { hash: string; digest: Buffer } | null = null;
  return async (password, hash) => {
    const given = digest(password);
    if (good?.hash === hash && timingSafeEqual(good.digest, given)) return true;
    const [salt, key] = hash.split(':');
    const derived = await derive(password, Buffer.from(salt, 'hex'), KEY_BYTES);
    if (!timingSafeEqual(derived, Buffer.from(key, 'hex'))) return false;
    good = { hash, digest: given };
    return true;
  };
}
