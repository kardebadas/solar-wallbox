import { isIP } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { passwordChecker } from '../password.ts';

/** Needs no password, so that a health check does not have to know it. */
export const HEALTH_PATH = '/api/health';

function passwordOf(header: string | undefined): string | null {
  const [scheme, encoded] = header?.split(' ') ?? [];
  if (scheme?.toLowerCase() !== 'basic' || !encoded) return null;
  const credentials = Buffer.from(encoded, 'base64').toString();
  const colon = credentials.indexOf(':');
  return colon < 0 ? null : credentials.slice(colon + 1);
}

/** HTTP Basic auth on every request while there is a password; any user name is accepted. */
export function requirePassword(app: FastifyInstance, passwordHash: () => string): void {
  const matches = passwordChecker();
  app.addHook('onRequest', async (request, reply) => {
    const hash = passwordHash();
    if (!hash || request.routeOptions.url === HEALTH_PATH) return;
    const given = passwordOf(request.headers.authorization);
    if (given !== null && await matches(given, hash)) return;
    return reply
      .code(401)
      .header('www-authenticate', 'Basic realm="solar-wallbox", charset="UTF-8"')
      .send({ error: 'Unauthorized' });
  });
}

/** The name in a `Host` header, without port or IPv6 brackets; '' if malformed. */
export function hostName(header: string | undefined): string {
  const match = header?.match(/^(?:\[([^\]]*)\]|([^:[\]]*))(?::\d+)?$/);
  return (match?.[1] ?? match?.[2] ?? '').toLowerCase();
}

export function isKnownHost(name: string, allowed: readonly string[]): boolean {
  const local = isIP(name) !== 0 || name === 'localhost' || name.endsWith('.local') || name.endsWith('.lan');
  return local || allowed.includes(name);
}

/** Against DNS rebinding: another site's domain name pointed at this server is refused. */
export function requireKnownHost(app: FastifyInstance, allowed: () => readonly string[]): void {
  app.addHook('onRequest', async (request, reply) => {
    if (isKnownHost(hostName(request.headers.host), allowed())) return;
    return reply.code(403).send({ error: 'Unknown host name; add it to the allowed host names in Settings' });
  });
}
