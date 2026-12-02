import type { FastifyBaseLogger } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  checkResultSchema,
  checksPageSchema,
  checksQuerySchema,
  createMonitorInputSchema,
  metricsQuerySchema,
  monitorIdParamsSchema,
  monitorMetricsSchema,
  monitorSchema,
  monitorSummarySchema,
  updateMonitorInputSchema,
  WEBHOOK_MONITOR_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TOLERANCE_SEC,
  webhookEndpointSchema,
} from '@pulseops/shared';
import type { Database } from '../../db/client';
import { toCheckResult, toMonitor } from '../../db/mappers';
import type { MonitorRow } from '../../db/schema';
import { conflict } from '../../lib/http-error';
import { runMonitorCheck } from '../../worker/check-runner';
import type { AlertEngine } from '../../services/alertEngine';
import type { EventBus } from '../../services/redis-primitives';
import type { Prober } from '../../worker/probe';
import type { MonitorScheduler } from '../../worker/scheduler';
import type { SslScheduler } from '../../worker/ssl-sweep';
import type { GuardOptions } from '../../worker/ssrf';
import { requireAuth } from '../auth/require-auth';
import {
  assertTargetAllowed,
  createMonitor,
  deleteMonitor,
  getMetrics,
  getOwnedMonitor,
  listChecks,
  listMonitors,
  summarize,
  updateMonitor,
} from './service';

export interface MonitorRouteDeps {
  db: Database;
  scheduler: MonitorScheduler;
  sslScheduler: SslScheduler;
  probe: Prober;
  guard: GuardOptions;
  engine: AlertEngine;
  bus: EventBus;
  triggerRateLimitPerMinute: number;
}

/**
 * Keeps BullMQ in step with the row. A Redis hiccup must not fail the HTTP
 * request after the database write succeeded; the worker's boot-time sync
 * repairs any drift.
 */
async function reschedule(scheduler: MonitorScheduler, row: MonitorRow, log: FastifyBaseLogger): Promise<void> {
  try {
    if (row.currentStatus === 'PAUSED') await scheduler.remove(row.id);
    else await scheduler.upsert({ id: row.id, intervalSec: row.intervalSec });
  } catch (err) {
    log.error({ err, monitorId: row.id }, 'failed to update check schedule; worker sync will retry');
  }
}

/** Same failure policy as `reschedule`: the hourly sweep picks up anything missed. */
async function requestSslInspection(ssl: SslScheduler, row: MonitorRow, log: FastifyBaseLogger): Promise<void> {
  try {
    await ssl.inspectSoon(row.id);
  } catch (err) {
    log.error({ err, monitorId: row.id }, 'failed to queue ssl inspection; the sweep will cover it');
  }
}

export const monitorRoutes: FastifyPluginAsyncZod<MonitorRouteDeps> = async (app, deps) => {
  const { db, scheduler, sslScheduler, probe, guard, engine, bus } = deps;
  app.addHook('onRequest', requireAuth);

  app.get('/', { schema: { response: { 200: z.array(monitorSummarySchema) } } }, async (request) =>
    listMonitors(db, request.user.sub),
  );

  app.post(
    '/',
    { schema: { body: createMonitorInputSchema, response: { 201: monitorSchema } } },
    async (request, reply) => {
      await assertTargetAllowed(request.body.url, guard);
      const row = await createMonitor(db, request.user.sub, request.body);
      await reschedule(scheduler, row, request.log);
      if (row.url.startsWith('https://')) await requestSslInspection(sslScheduler, row, request.log);
      return reply.code(201).send(toMonitor(row));
    },
  );

  app.get(
    '/:id',
    { schema: { params: monitorIdParamsSchema, response: { 200: monitorSummarySchema } } },
    async (request) => {
      const row = await getOwnedMonitor(db, request.user.sub, request.params.id);
      const [summary] = await summarize(db, [row]);
      if (summary === undefined) throw new Error('summarize() dropped a row');
      return summary;
    },
  );

  app.patch(
    '/:id',
    { schema: { params: monitorIdParamsSchema, body: updateMonitorInputSchema, response: { 200: monitorSchema } } },
    async (request) => {
      const existing = await getOwnedMonitor(db, request.user.sub, request.params.id);
      if (request.body.url !== undefined) await assertTargetAllowed(request.body.url, guard);
      const row = await updateMonitor(db, existing, request.body);
      await reschedule(scheduler, row, request.log);
      // Re-inspect on any URL change; a move to plain http lets the inspector close SSL incidents.
      if (row.url !== existing.url) await requestSslInspection(sslScheduler, row, request.log);
      if (row.currentStatus !== existing.currentStatus) {
        // Pausing or resuming starts the flap-prevention streak from scratch.
        await engine.reset(row.id);
        await bus.publish(row.userId, {
          type: 'monitor.status',
          monitorId: row.id,
          status: row.currentStatus,
          previousStatus: existing.currentStatus,
          at: new Date().toISOString(),
        });
      }
      return toMonitor(row);
    },
  );

  app.delete(
    '/:id',
    { schema: { params: monitorIdParamsSchema, response: { 204: z.null() } } },
    async (request, reply) => {
      const row = await getOwnedMonitor(db, request.user.sub, request.params.id);
      await deleteMonitor(db, row.id);
      await engine.reset(row.id);
      try {
        await scheduler.remove(row.id);
      } catch (err) {
        request.log.error({ err, monitorId: row.id }, 'failed to remove check schedule; worker will drop it');
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/:id/checks',
    { schema: { params: monitorIdParamsSchema, querystring: checksQuerySchema, response: { 200: checksPageSchema } } },
    async (request) => {
      const row = await getOwnedMonitor(db, request.user.sub, request.params.id);
      return listChecks(db, row.id, request.query);
    },
  );

  app.get(
    '/:id/metrics',
    {
      schema: { params: monitorIdParamsSchema, querystring: metricsQuerySchema, response: { 200: monitorMetricsSchema } },
    },
    async (request) => {
      const row = await getOwnedMonitor(db, request.user.sub, request.params.id);
      return getMetrics(db, row.id, request.query.range);
    },
  );

  app.post(
    '/:id/trigger',
    {
      // Each trigger makes an outbound request; keep it from becoming a traffic amplifier.
      config: { rateLimit: { max: deps.triggerRateLimitPerMinute, timeWindow: '1 minute' } },
      schema: { params: monitorIdParamsSchema, response: { 200: checkResultSchema } },
    },
    async (request) => {
      const row = await getOwnedMonitor(db, request.user.sub, request.params.id);
      if (row.currentStatus === 'PAUSED') {
        throw conflict('MONITOR_PAUSED', 'Resume the monitor before running a check');
      }
      return toCheckResult(await runMonitorCheck({ db, probe, engine, bus }, row));
    },
  );

  app.get(
    '/:id/webhook',
    { schema: { params: monitorIdParamsSchema, response: { 200: webhookEndpointSchema } } },
    async (request) => {
      const row = await getOwnedMonitor(db, request.user.sub, request.params.id);
      return {
        monitorId: row.id,
        path: '/api/v1/webhooks/:source',
        secret: row.webhookSecret,
        signatureHeader: WEBHOOK_SIGNATURE_HEADER,
        monitorHeader: WEBHOOK_MONITOR_HEADER,
        toleranceSec: WEBHOOK_TOLERANCE_SEC,
      };
    },
  );
};
