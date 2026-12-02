import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { sql } from 'drizzle-orm';
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { ApiError } from '@pulseops/shared';
import type { Database } from './db/client';
import { HttpError } from './lib/http-error';
import { authRoutes } from './modules/auth/routes';
import { deviceRoutes } from './modules/devices/routes';
import { incidentRoutes } from './modules/incidents/routes';
import { monitorRoutes } from './modules/monitors/routes';
import { streamRoutes } from './modules/stream/routes';
import { webhookIngestRoutes, webhookQueryRoutes } from './modules/webhooks/routes';
import type { AlertEngine } from './services/alertEngine';
import type { EventBus, OnceStore } from './services/redis-primitives';
import type { Prober } from './worker/probe';
import type { MonitorScheduler } from './worker/scheduler';
import type { SslScheduler } from './worker/ssl-sweep';
import type { GuardOptions } from './worker/ssrf';

export const API_PREFIX = '/api/v1';

export interface AppDeps {
  db: Database;
  scheduler: MonitorScheduler;
  sslScheduler: SslScheduler;
  probe: Prober;
  engine: AlertEngine;
  bus: EventBus;
  /** Webhook replay protection. */
  once: OnceStore;
  /** DNS resolver / address policy for save-time URL checks (tests inject fakes). */
  guard?: GuardOptions;
  jwtSecret: string;
  jwtExpiresIn: string;
  corsOrigin?: string;
  /** Shared pino instance (see lib/logger.ts); omitted in tests to stay silent. */
  loggerInstance?: FastifyBaseLogger;
  /** Default per-user (or per-IP when anonymous) budget for every route (default 300/min). */
  globalRateLimitPerMinute?: number;
  /** Per-user push token (un)registrations per minute (default 20). */
  deviceRateLimitPerMinute?: number;
  /** Per-IP attempts per minute on register/login (default 10). */
  authRateLimitPerMinute?: number;
  /** Per-IP on-demand checks per minute (default 12): each one is an outbound request. */
  triggerRateLimitPerMinute?: number;
  /** Per-IP inbound webhook requests per minute (default 120). */
  webhookRateLimitPerMinute?: number;
  sseHeartbeatMs?: number;
}

const errorBody = (code: string, message: string): ApiError => ({ error: { code, message } });

/** Accept a caller's `x-request-id` only if it is short and boring; otherwise mint one. */
const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;
const requestIdFor = (req: { headers: Record<string, string | string[] | undefined> }) => {
  const incoming = req.headers['x-request-id'];
  return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
};

/** Authenticated callers get their own bucket (NAT-friendly); anonymous ones share their IP's. */
const rateLimitKey = (request: FastifyRequest) => {
  const user = request.user as { sub?: unknown } | undefined;
  return typeof user?.sub === 'string' ? `user:${user.sub}` : `ip:${request.ip}`;
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    ...(deps.loggerInstance === undefined ? { logger: false } : { loggerInstance: deps.loggerInstance }),
    genReqId: requestIdFor,
    requestIdLogLabel: 'requestId',
    trustProxy: true,
    // Monitor payloads are tiny; refuse anything large early.
    bodyLimit: 64 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.setErrorHandler((err, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      const first = err.validation[0];
      const where = first?.instancePath ? first.instancePath.replace(/^\//, '').replaceAll('/', '.') : err.validationContext;
      const message = `${where ? `${where}: ` : ''}${first?.message ?? 'Invalid request'}`;
      return reply.code(400).send(errorBody('VALIDATION_ERROR', message));
    }
    if (isResponseSerializationError(err)) {
      request.log.error({ err, issues: err.cause.issues }, 'response failed its schema');
      return reply.code(500).send(errorBody('INTERNAL_ERROR', 'Something went wrong on our side'));
    }
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send(errorBody(err.code, err.message));
    }
    const { statusCode, code, message } = (typeof err === 'object' && err !== null ? err : {}) as {
      statusCode?: unknown;
      code?: unknown;
      message?: unknown;
    };
    const status = typeof statusCode === 'number' ? statusCode : 500;
    if (status < 500) {
      // Fastify / plugin client errors: rate limit (429), bad JSON (400), payload too large (413).
      const errorCode = status === 429 ? 'RATE_LIMITED' : typeof code === 'string' ? code : 'BAD_REQUEST';
      return reply.code(status).send(errorBody(errorCode, typeof message === 'string' ? message : 'Bad request'));
    }
    request.log.error({ err }, 'unhandled error');
    return reply.code(500).send(errorBody('INTERNAL_ERROR', 'Something went wrong on our side'));
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send(errorBody('ROUTE_NOT_FOUND', `${request.method} ${request.url} does not exist`)),
  );

  await app.register(cors, {
    origin: deps.corsOrigin === undefined || deps.corsOrigin === '*' ? true : deps.corsOrigin.split(','),
    // The plugin's default is GET,HEAD,POST; browsers would block PATCH/DELETE preflights.
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  // Echo the id so a mobile bug report can be matched to server logs.
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  // Global budget on every route, evaluated after auth (`preHandler`) so it can key on the user.
  // Routes with tighter needs (login, trigger, webhooks, devices) override `max` in their config.
  await app.register(rateLimit, {
    global: true,
    hook: 'preHandler',
    max: deps.globalRateLimitPerMinute ?? 300,
    timeWindow: '1 minute',
    keyGenerator: rateLimitKey,
  });
  await app.register(jwt, { secret: deps.jwtSecret, sign: { expiresIn: deps.jwtExpiresIn } });

  app.get('/health', { config: { rateLimit: false } }, async (_request, reply) => {
    try {
      await deps.db.execute(sql`select 1`);
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'degraded', database: 'unreachable' });
    }
  });

  await app.register(authRoutes, {
    prefix: `${API_PREFIX}/auth`,
    db: deps.db,
    rateLimitPerMinute: deps.authRateLimitPerMinute ?? 10,
  });
  await app.register(monitorRoutes, {
    prefix: `${API_PREFIX}/monitors`,
    db: deps.db,
    scheduler: deps.scheduler,
    sslScheduler: deps.sslScheduler,
    probe: deps.probe,
    guard: deps.guard ?? {},
    engine: deps.engine,
    bus: deps.bus,
    triggerRateLimitPerMinute: deps.triggerRateLimitPerMinute ?? 12,
  });
  await app.register(incidentRoutes, { prefix: `${API_PREFIX}/incidents`, db: deps.db, bus: deps.bus });
  await app.register(webhookQueryRoutes, { prefix: `${API_PREFIX}/webhooks`, db: deps.db });
  await app.register(webhookIngestRoutes, {
    prefix: `${API_PREFIX}/webhooks`,
    db: deps.db,
    once: deps.once,
    bus: deps.bus,
    ingestRateLimitPerMinute: deps.webhookRateLimitPerMinute ?? 120,
  });
  await app.register(deviceRoutes, {
    prefix: `${API_PREFIX}/devices`,
    db: deps.db,
    rateLimitPerMinute: deps.deviceRateLimitPerMinute ?? 20,
  });
  await app.register(streamRoutes, { prefix: `${API_PREFIX}/stream`, bus: deps.bus, heartbeatMs: deps.sseHeartbeatMs });

  return app;
}
