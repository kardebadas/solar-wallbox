import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { ControlLoop } from '../control/loop.ts';
import type { LiveState } from '../../shared/types.ts';

/**
 * `GET /api/events`: server-sent events, the current `LiveState` and then one per tick.
 * A stream ends when the password is no longer the one it was opened with.
 */
export function registerEvents(
  app: FastifyInstance, loop: Pick<ControlLoop, 'state' | 'subscribe'>, passwordHash: () => string,
): void {
  const streams = new Set<ServerResponse>();
  // A HEAD route would run this handler and never answer.
  app.get('/api/events', { exposeHeadRoute: false }, (_request, reply) => {
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'x-accel-buffering': 'no',
    });
    const openedWith = passwordHash();
    const send = (state: LiveState) => {
      // A tick can publish while `app.close()` has ended the stream but not yet closed it.
      if (stream.writableEnded) return;
      // Looked at on each tick (a save ticks at once), so the reset tool counts too.
      if (passwordHash() !== openedWith) stream.end();
      else stream.write(`data: ${JSON.stringify(state)}\n\n`);
    };
    send(loop.state());
    const unsubscribe = loop.subscribe(send);
    streams.add(stream);
    stream.on('close', () => {
      unsubscribe();
      streams.delete(stream);
    });
  });
  // Open streams would keep `app.close()` waiting for ever.
  app.addHook('preClose', async () => {
    for (const stream of streams) stream.end();
  });
}
