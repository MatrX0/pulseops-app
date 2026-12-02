import { and, desc, eq, gte, ilike, lt, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import {
  inboundWebhookBodySchema,
  WEBHOOK_MONITOR_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TOLERANCE_SEC,
  webhookListQuerySchema,
  webhookPageSchema,
  webhookSourceParamsSchema,
  type WebhookSource,
} from '@pulseops/shared';
import { z } from 'zod';
import type { Database } from '../../db/client';
import { toWebhookEvent } from '../../db/mappers';
import { monitors, webhookEvents } from '../../db/schema';
import { HttpError } from '../../lib/http-error';
import type { EventBus, OnceStore } from '../../services/redis-primitives';
import { requireAuth } from '../auth/require-auth';
import { verifySignature, type SignatureFailure } from './signature';

export interface WebhookRouteDeps {
  db: Database;
  once: OnceStore;
  bus: EventBus;
  ingestRateLimitPerMinute: number;
}

const MAX_BODY_BYTES = 64 * 1024;
const uuidSchema = z.uuid();

const FAILURE_MESSAGES: Record<SignatureFailure | 'REPLAYED' | 'UNKNOWN_MONITOR', string> = {
  MISSING: 'Missing X-PulseOps-Signature header',
  MALFORMED: 'X-PulseOps-Signature must look like t=<unix seconds>,v1=<hex sha256>',
  STALE: `Timestamp is more than ${WEBHOOK_TOLERANCE_SEC / 60} minutes away from server time`,
  MISMATCH: 'Signature does not match the request body',
  REPLAYED: 'This signature was already used',
  UNKNOWN_MONITOR: 'Signature verification failed',
};

const accepted = z.object({ id: z.uuid(), receivedAt: z.string() });

/**
 * `POST /api/v1/webhooks/:source` — public, HMAC-authenticated ingestion.
 * The JSON parser is replaced in this scope so the signature is checked over
 * the exact bytes that were sent.
 */
export const webhookIngestRoutes: FastifyPluginAsyncZod<WebhookRouteDeps> = async (app, deps) => {
  const { db, once, bus } = deps;

  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: MAX_BODY_BYTES }, (_req, body, done) =>
    done(null, body),
  );

  async function reject(
    monitor: { id: string; userId: string; name: string },
    source: WebhookSource,
    responseStatus: number,
    reason: string,
  ): Promise<void> {
    // Record the attempt (never the unverified body) so users can debug their sender.
    const [row] = await db
      .insert(webhookEvents)
      .values({
        monitorId: monitor.id,
        source,
        event: 'signature.rejected',
        status: 'fail',
        signatureValid: responseStatus !== 401,
        responseStatus,
        payload: { rejected: reason },
      })
      .returning();
    if (row !== undefined) await bus.publish(monitor.userId, { type: 'webhook.received', event: toWebhookEvent(row, monitor.name) });
  }

  app.post(
    '/:source',
    {
      config: { rateLimit: { max: deps.ingestRateLimitPerMinute, timeWindow: '1 minute' } },
      schema: { params: webhookSourceParamsSchema, response: { 202: accepted } },
    },
    async (request, reply) => {
      const { source } = request.params;
      const raw = request.body;
      if (!Buffer.isBuffer(raw)) throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the payload as application/json');

      const monitorHeader = request.headers[WEBHOOK_MONITOR_HEADER];
      const monitorId = uuidSchema.safeParse(monitorHeader);
      if (!monitorId.success) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'X-PulseOps-Monitor must be the monitor id');
      }
      const [monitor] = await db
        .select({ id: monitors.id, userId: monitors.userId, name: monitors.name, secret: monitors.webhookSecret })
        .from(monitors)
        .where(eq(monitors.id, monitorId.data))
        .limit(1);
      // Same 401 as a bad signature: don't reveal which monitor ids exist.
      if (monitor === undefined) throw new HttpError(401, 'INVALID_SIGNATURE', FAILURE_MESSAGES.UNKNOWN_MONITOR);

      const header = request.headers[WEBHOOK_SIGNATURE_HEADER];
      const verdict = verifySignature({
        secret: monitor.secret,
        header: typeof header === 'string' ? header : undefined,
        rawBody: raw,
      });
      if (!verdict.ok) {
        await reject(monitor, source, 401, verdict.reason);
        throw new HttpError(401, verdict.reason === 'STALE' ? 'STALE_TIMESTAMP' : 'INVALID_SIGNATURE', FAILURE_MESSAGES[verdict.reason]);
      }

      // Within the tolerance window a captured request could be resent verbatim; each signature works once.
      const fresh = await once.claim(`webhook:sig:${monitor.id}:${verdict.signature}`, WEBHOOK_TOLERANCE_SEC * 2);
      if (!fresh) {
        await reject(monitor, source, 401, 'REPLAYED');
        throw new HttpError(401, 'REPLAYED', FAILURE_MESSAGES.REPLAYED);
      }

      let json: unknown;
      try {
        json = JSON.parse(raw.toString('utf8'));
      } catch {
        await reject(monitor, source, 422, 'INVALID_JSON');
        throw new HttpError(422, 'INVALID_JSON', 'Body is not valid JSON');
      }
      const body = inboundWebhookBodySchema.safeParse(json);
      if (!body.success) {
        const issue = body.error.issues[0];
        await reject(monitor, source, 422, 'INVALID_BODY');
        throw new HttpError(422, 'INVALID_BODY', `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}`);
      }

      const [row] = await db
        .insert(webhookEvents)
        .values({
          monitorId: monitor.id,
          source,
          event: body.data.event,
          status: body.data.status,
          signatureValid: true,
          responseStatus: 202,
          payload: body.data,
        })
        .returning();
      if (row === undefined) throw new Error('webhook insert returned no row');
      await bus.publish(monitor.userId, { type: 'webhook.received', event: toWebhookEvent(row, monitor.name) });
      return reply.code(202).send({ id: row.id, receivedAt: row.receivedAt.toISOString() });
    },
  );
};

/** `GET /api/v1/webhooks` — the caller's events, newest first, with search and severity filters. */
export const webhookQueryRoutes: FastifyPluginAsyncZod<{ db: Database }> = async (app, { db }) => {
  app.get(
    '/',
    { onRequest: requireAuth, schema: { querystring: webhookListQuerySchema, response: { 200: webhookPageSchema } } },
    async (request) => {
      const q = request.query;
      const conditions: (SQL | undefined)[] = [eq(monitors.userId, request.user.sub)];
      if (q.monitorId !== undefined) conditions.push(eq(webhookEvents.monitorId, q.monitorId));
      if (q.before !== undefined) conditions.push(lt(webhookEvents.receivedAt, new Date(q.before)));
      if (q.severity === 'rejected') {
        conditions.push(or(eq(webhookEvents.signatureValid, false), gte(webhookEvents.responseStatus, 400)));
      } else if (q.severity !== undefined) {
        conditions.push(eq(webhookEvents.status, q.severity), eq(webhookEvents.signatureValid, true), lt(webhookEvents.responseStatus, 400));
      }
      if (q.q !== undefined && q.q !== '') {
        const pattern = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        conditions.push(
          or(
            ilike(webhookEvents.event, pattern),
            ilike(monitors.name, pattern),
            ilike(sql`${webhookEvents.source}::text`, pattern),
            ilike(sql`${webhookEvents.payload}::text`, pattern),
          ),
        );
      }

      const rows = await db
        .select({ event: webhookEvents, monitorName: monitors.name })
        .from(webhookEvents)
        .innerJoin(monitors, eq(monitors.id, webhookEvents.monitorId))
        .where(and(...conditions))
        .orderBy(desc(webhookEvents.receivedAt), desc(webhookEvents.id))
        .limit(q.limit + 1);

      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        items: page.map((r) => toWebhookEvent(r.event, r.monitorName)),
        nextCursor: rows.length > q.limit && last !== undefined ? last.event.receivedAt.toISOString() : null,
      };
    },
  );
};
