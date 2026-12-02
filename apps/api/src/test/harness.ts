import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { expect } from 'vitest';
import type { AuthResponse, Monitor } from '@pulseops/shared';
import { API_PREFIX, buildApp } from '../app';
import type { Database } from '../db/client';
import { MIGRATIONS_FOLDER } from '../db/migrations-path';
import * as schema from '../db/schema';
import { AlertEngine } from '../services/alertEngine';
import type { AlertNotifier } from '../services/notifications';
import {
  createMemoryEventBus,
  createMemoryOnceStore,
  createMemoryStreakCounters,
} from '../services/redis-primitives';
import type { Prober, ProbeResult } from '../worker/probe';
import type { MonitorScheduler, ScheduledMonitor } from '../worker/scheduler';
import type { SslScheduler } from '../worker/ssl-sweep';
import type { Resolver } from '../worker/ssrf';

/*
 * Real SQL (PGlite runs Postgres in-process) with the real migrations.
 * Redis-backed pieces use their in-memory twins; the network is faked.
 */

export class FakeScheduler implements MonitorScheduler {
  readonly scheduled = new Map<string, number>();
  async upsert(m: ScheduledMonitor) {
    this.scheduled.set(m.id, m.intervalSec);
  }
  async remove(id: string) {
    this.scheduled.delete(id);
  }
  async sync(active: readonly ScheduledMonitor[]) {
    this.scheduled.clear();
    for (const m of active) this.scheduled.set(m.id, m.intervalSec);
    return { upserted: active.length, removed: 0 };
  }
  async close() {}
}

export class FakeSslScheduler implements SslScheduler {
  readonly requested: string[] = [];
  async inspectSoon(monitorId: string) {
    this.requested.push(monitorId);
  }
  async ensureSweep() {}
  async close() {}
}

export const OK: ProbeResult = {
  statusCode: 200,
  latencyMs: 87,
  isSuccess: true,
  errorCategory: null,
  errorMessage: null,
  finalUrl: '',
  redirects: 0,
};

export const HTTP_503: ProbeResult = {
  ...OK,
  statusCode: 503,
  latencyMs: 140,
  isSuccess: false,
  errorCategory: 'UNEXPECTED_STATUS',
  errorMessage: 'Status 503',
};

/** Fake DNS: `sneaky.example` is internal, everything else public. */
export const testResolver: Resolver = async (host) =>
  host === 'sneaky.example' ? [{ address: '10.0.0.8', family: 4 }] : [{ address: '93.184.215.14', family: 4 }];

export const TEST_JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

export async function createHarness(
  options: {
    authRateLimitPerMinute?: number;
    sseHeartbeatMs?: number;
    globalRateLimitPerMinute?: number;
    deviceRateLimitPerMinute?: number;
  } = {},
) {
  const pg = new PGlite();
  await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS_FOLDER });
  // PGlite's Drizzle handle shares the PgDatabase query-builder API used in production.
  const db = drizzle(pg, { schema }) as unknown as Database;

  const scheduler = new FakeScheduler();
  const sslScheduler = new FakeSslScheduler();
  const bus = createMemoryEventBus();
  const once = createMemoryOnceStore();
  const notifications: Parameters<AlertNotifier['notify']>[0][] = [];
  const notifier: AlertNotifier = {
    async notify(alert) {
      notifications.push(alert);
    },
  };
  const log = pino({ level: 'silent' });
  const engine = new AlertEngine({ db, streaks: createMemoryStreakCounters(), once, bus, notifier, log });

  let next: ProbeResult = OK;
  const probe: Prober = async () => next;

  const app: FastifyInstance = await buildApp({
    db,
    scheduler,
    sslScheduler,
    probe,
    engine,
    bus,
    once,
    guard: { resolver: testResolver },
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresIn: '1h',
    authRateLimitPerMinute: options.authRateLimitPerMinute ?? 1_000,
    webhookRateLimitPerMinute: 1_000,
    triggerRateLimitPerMinute: 1_000,
    globalRateLimitPerMinute: options.globalRateLimitPerMinute ?? 100_000,
    deviceRateLimitPerMinute: options.deviceRateLimitPerMinute ?? 1_000,
    sseHeartbeatMs: options.sseHeartbeatMs,
  });

  let users = 0;
  async function signUp() {
    users += 1;
    const res = await app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/register`,
      payload: { email: `dev${users}-${Math.random().toString(36).slice(2, 8)}@example.com`, password: 'hunter2hunter2' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<AuthResponse>();
    return { token: body.token, userId: body.user.id, auth: { authorization: `Bearer ${body.token}` } };
  }

  async function addMonitor(auth: { authorization: string }, body: Record<string, unknown> = {}) {
    return app.inject({
      method: 'POST',
      url: `${API_PREFIX}/monitors`,
      headers: auth,
      payload: { name: 'Auth API', url: 'https://api.example.com/health', intervalSec: 30, ...body },
    });
  }

  async function createMonitor(auth: { authorization: string }, body: Record<string, unknown> = {}): Promise<Monitor> {
    const res = await addMonitor(auth, body);
    expect(res.statusCode).toBe(201);
    return res.json<Monitor>();
  }

  /** Runs one check through the real route → runner → alert engine path. */
  async function trigger(auth: { authorization: string }, monitorId: string, result: ProbeResult) {
    next = result;
    const res = await app.inject({ method: 'POST', url: `${API_PREFIX}/monitors/${monitorId}/trigger`, headers: auth });
    expect(res.statusCode).toBe(200);
    return res;
  }

  return {
    app,
    db,
    pg,
    scheduler,
    sslScheduler,
    bus,
    once,
    log,
    engine,
    notifications,
    setProbe: (result: ProbeResult) => {
      next = result;
    },
    signUp,
    addMonitor,
    createMonitor,
    trigger,
    async close() {
      await app.close();
      await pg.close();
    },
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;
