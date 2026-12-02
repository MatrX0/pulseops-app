import type { FastifyPluginAsync } from 'fastify';
import type { StreamEvent } from '@pulseops/shared';
import type { EventBus } from '../../services/redis-primitives';
import { requireAuth } from '../auth/require-auth';

const HEARTBEAT_MS = 25_000;

/**
 * `GET /api/v1/stream` — Server-Sent Events with the caller's monitor status
 * changes, new checks, incidents and webhooks. Auth uses the normal bearer
 * header (the mobile client streams with `expo/fetch`), never a query token.
 */
export const streamRoutes: FastifyPluginAsync<{ bus: EventBus; heartbeatMs?: number }> = async (app, { bus, heartbeatMs }) => {
  app.get('/', { onRequest: requireAuth }, (request, reply) => {
    reply.hijack();
    const res = reply.raw;
    // Keep headers other hooks set (CORS) — hijacking bypasses Fastify's send.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) res.setHeader(name, value);
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const send = (event: StreamEvent) => {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    send({ type: 'ready', at: new Date().toISOString() });

    const unsubscribe = bus.subscribe(request.user.sub, send);
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), heartbeatMs ?? HEARTBEAT_MS);
    heartbeat.unref();

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
};
