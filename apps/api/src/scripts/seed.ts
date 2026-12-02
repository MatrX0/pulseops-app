import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { CheckErrorCategory, IncidentEvent, WebhookSource, WebhookStatus } from '@pulseops/shared';
import type { Database } from '../db/client';
import { checkResults, incidents, monitors, users, webhookEvents, type NewCheckResultRow } from '../db/schema';
import { hashPassword } from '../lib/password';

/**
 * Portfolio seed: one demo account with four realistic monitors, 24h of
 * latency history, resolved incidents (with full timelines) and a webhook log
 * that includes a rejected signature.
 *
 * Monitors point at public echo endpoints (httpbin.org by default) so the live
 * poller keeps them green on camera; change one URL to `/status/503` to stage
 * an outage. Seeded latency (~570–640ms) matches what httpbin.org answers from
 * Europe, so history and live checks line up on the chart. History comes from
 * a fixed PRNG seed, so every run looks the same relative to "now".
 *
 *   pnpm --filter api db:seed            # refuses if the demo account exists
 *   pnpm --filter api db:seed --reset    # deletes the demo account first (cascade)
 */

export const DEMO_EMAIL = 'demo@pulseops.dev';
export const DEMO_PASSWORD = 'pulseops-demo';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Deterministic PRNG (mulberry32) so the seeded charts are reproducible. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface FailureWindow {
  /** Start, in ms before now. */
  agoMs: number;
  /** How many consecutive checks fail. */
  checks: number;
  category: CheckErrorCategory;
  statusCode: number | null;
  message: string;
  /** Cause token shown on the incident card. */
  cause: string;
  /** Opens (and later resolves) an incident; false = a single flap the engine absorbed. */
  incident: boolean;
  acknowledgedAfterMs?: number;
}

interface SeedMonitor {
  name: string;
  path: string;
  method: 'GET' | 'POST' | 'HEAD';
  intervalSec: 30 | 60 | 300;
  expectedStatus: number;
  baseLatencyMs: number;
  jitterMs: number;
  failureThreshold: number;
  failures: FailureWindow[];
}

const MONITORS: SeedMonitor[] = [
  {
    name: 'API Gateway',
    path: '/status/200',
    method: 'GET',
    intervalSec: 30,
    expectedStatus: 200,
    baseLatencyMs: 590,
    jitterMs: 55,
    failureThreshold: 3,
    // A lone 502 three hours ago: DEGRADED for one check, no page. Flap prevention on the chart.
    failures: [
      { agoMs: 3 * HOUR + 12 * MINUTE, checks: 1, category: 'UNEXPECTED_STATUS', statusCode: 502, message: 'Status 502', cause: 'HTTP 502', incident: false },
    ],
  },
  {
    name: 'Auth Service',
    path: '/get?service=auth',
    method: 'GET',
    intervalSec: 60,
    expectedStatus: 200,
    baseLatencyMs: 615,
    jitterMs: 60,
    failureThreshold: 3,
    failures: [
      {
        agoMs: 9 * HOUR + 40 * MINUTE,
        checks: 6,
        category: 'UNEXPECTED_STATUS',
        statusCode: 503,
        message: 'Status 503',
        cause: 'HTTP 503',
        incident: true,
        acknowledgedAfterMs: 4 * MINUTE,
      },
    ],
  },
  {
    name: 'Payment Webhook',
    path: '/anything/payments/webhook',
    method: 'POST',
    intervalSec: 60,
    expectedStatus: 200,
    baseLatencyMs: 640,
    jitterMs: 70,
    failureThreshold: 2,
    failures: [
      { agoMs: 15 * HOUR + 5 * MINUTE, checks: 4, category: 'TIMEOUT', statusCode: null, message: 'No response within 5000ms', cause: 'Timeout > 5000ms', incident: true },
    ],
  },
  {
    name: 'Staging DB Proxy',
    path: '/status/204',
    method: 'HEAD',
    intervalSec: 300,
    expectedStatus: 204,
    baseLatencyMs: 570,
    jitterMs: 45,
    failureThreshold: 2,
    failures: [
      {
        agoMs: 20 * HOUR + 30 * MINUTE,
        checks: 3,
        category: 'CONNECTION_REFUSED',
        statusCode: null,
        message: 'connect ECONNREFUSED',
        cause: 'Connection refused',
        incident: true,
        acknowledgedAfterMs: 7 * MINUTE,
      },
    ],
  },
];

export interface SeedOptions {
  now?: Date;
  /** Base URL for the monitored endpoints. */
  targetBase?: string;
  /** Delete an existing demo account (and everything it owns) first. */
  reset?: boolean;
}

export type SeedResult =
  | { status: 'exists'; email: string }
  | { status: 'seeded'; email: string; password: string; monitors: number; checks: number; incidents: number; webhooks: number };

export async function seedDemo(db: Database, options: SeedOptions = {}): Promise<SeedResult> {
  const now = (options.now ?? new Date()).getTime();
  const targetBase = (options.targetBase ?? 'https://httpbin.org').replace(/\/+$/, '');
  const rand = prng(0x5eed);

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, DEMO_EMAIL)).limit(1);
  if (existing !== undefined) {
    if (options.reset !== true) return { status: 'exists', email: DEMO_EMAIL };
    await db.delete(users).where(eq(users.id, existing.id)); // cascades to monitors, checks, incidents, webhooks, devices
  }

  const [user] = await db
    .insert(users)
    .values({ email: DEMO_EMAIL, passwordHash: await hashPassword(DEMO_PASSWORD), createdAt: new Date(now - 30 * DAY) })
    .returning();
  if (user === undefined) throw new Error('demo user insert returned no row');

  let checkCount = 0;
  let incidentCount = 0;
  const monitorIds: string[] = [];

  for (const [index, spec] of MONITORS.entries()) {
    const [monitor] = await db
      .insert(monitors)
      .values({
        userId: user.id,
        name: spec.name,
        url: `${targetBase}${spec.path}`,
        method: spec.method,
        intervalSec: spec.intervalSec,
        timeoutMs: 5000,
        expectedStatus: spec.expectedStatus,
        failureThreshold: spec.failureThreshold,
        recoveryThreshold: 2,
        currentStatus: 'UP',
        webhookSecret: randomBytes(32).toString('base64url'),
        createdAt: new Date(now - (21 - index) * DAY),
      })
      .returning();
    if (monitor === undefined) throw new Error('monitor insert returned no row');
    monitorIds.push(monitor.id);

    // 24h of checks, oldest first, aligned to the monitor's interval.
    const step = spec.intervalSec * 1000;
    const count = Math.floor(DAY / step);
    const rows: NewCheckResultRow[] = [];
    const failingAt = new Map<number, FailureWindow>();
    for (const w of spec.failures) {
      const first = count - Math.round(w.agoMs / step);
      for (let k = 0; k < w.checks; k++) failingAt.set(first + k, w);
    }

    for (let i = 0; i < count; i++) {
      const checkedAt = new Date(now - (count - i) * step);
      // Busier daytime traffic: latency follows a gentle sine with Gaussian-ish jitter and rare spikes.
      const hour = checkedAt.getUTCHours() + checkedAt.getUTCMinutes() / 60;
      const diurnal = Math.sin(((hour - 8) / 24) * 2 * Math.PI) * spec.jitterMs * 0.8;
      const jitter = (rand() + rand() + rand() - 1.5) * spec.jitterMs;
      const spike = rand() < 0.012 ? spec.baseLatencyMs * (0.8 + rand()) : 0;
      const latencyMs = Math.max(12, Math.round(spec.baseLatencyMs + diurnal + jitter + spike));

      const failure = failingAt.get(i);
      if (failure === undefined) {
        rows.push({ monitorId: monitor.id, statusCode: spec.expectedStatus, latencyMs, isSuccess: true, errorCategory: null, errorMessage: null, checkedAt });
      } else {
        rows.push({
          monitorId: monitor.id,
          statusCode: failure.statusCode,
          latencyMs: failure.category === 'TIMEOUT' ? 5000 : failure.category === 'CONNECTION_REFUSED' ? Math.round(3 + rand() * 6) : latencyMs,
          isSuccess: false,
          errorCategory: failure.category,
          errorMessage: failure.message,
          checkedAt,
        });
      }
    }
    for (let i = 0; i < rows.length; i += 1000) await db.insert(checkResults).values(rows.slice(i, i + 1000));
    checkCount += rows.length;

    // Resolved incidents reconstructed from the same windows, as the engine would have written them.
    for (const w of spec.failures.filter((f) => f.incident)) {
      const first = count - Math.round(w.agoMs / step);
      const at = (k: number) => new Date(now - (count - (first + k)) * step);
      const openedAt = at(spec.failureThreshold - 1);
      const recoveredAt = at(w.checks + 1); // second success after the window (recovery threshold 2)
      const timeline: IncidentEvent[] = [];
      for (let k = 0; k < spec.failureThreshold; k++) {
        timeline.push({ type: 'CHECK_FAILED', at: at(k).toISOString(), detail: `${w.cause} on check ${k + 1} of ${spec.failureThreshold}` });
      }
      timeline.push({ type: 'OPENED', at: openedAt.toISOString(), detail: `${spec.failureThreshold} consecutive failures, monitor marked DOWN` });
      timeline.push({ type: 'NOTIFIED', at: new Date(openedAt.getTime() + 1200).toISOString(), detail: 'Critical alert sent' });
      let acknowledgedAt: Date | null = null;
      if (w.acknowledgedAfterMs !== undefined) {
        acknowledgedAt = new Date(openedAt.getTime() + w.acknowledgedAfterMs);
        timeline.push({ type: 'ACKNOWLEDGED', at: acknowledgedAt.toISOString(), detail: `Acknowledged by ${DEMO_EMAIL}` });
      }
      timeline.push({ type: 'RESOLVED', at: recoveredAt.toISOString(), detail: '2 consecutive successful checks, monitor back UP' });

      await db.insert(incidents).values({
        monitorId: monitor.id,
        kind: 'AVAILABILITY',
        severity: 'CRITICAL',
        status: 'RESOLVED',
        summary: `${w.cause} — ${spec.failureThreshold} consecutive failures`,
        cause: w.cause,
        confirmedFailures: spec.failureThreshold,
        timeline,
        startedAt: openedAt,
        acknowledgedAt,
        resolvedAt: recoveredAt,
        durationSec: Math.round((recoveredAt.getTime() - openedAt.getTime()) / 1000),
      });
      incidentCount += 1;
    }
  }

  const [gateway, auth, payments, staging] = monitorIds as [string, string, string, string];
  const hook = (
    monitorId: string,
    agoMs: number,
    source: WebhookSource,
    event: string,
    status: WebhookStatus,
    payload: Record<string, unknown>,
    verdict: { signatureValid: boolean; responseStatus: number } = { signatureValid: true, responseStatus: 202 },
  ) => ({ monitorId, source, event, status, payload, receivedAt: new Date(now - agoMs), ...verdict });

  const webhookRows = [
    hook(gateway, 22 * HOUR, 'github_actions', 'deploy.finished', 'ok', { event: 'deploy.finished', status: 'ok', message: 'api-gateway v2.14.0 rolled out to production', data: { sha: '9f2c1ab', durationSec: 184 } }),
    hook(staging, 20 * HOUR + 20 * MINUTE, 'ci_cd', 'migration.failed', 'fail', { event: 'migration.failed', status: 'fail', message: 'pg proxy restart during migration 0042', data: { job: 'db-migrate', exitCode: 1 } }),
    hook(payments, 15 * HOUR, 'stripe', 'invoice.payment_failed', 'warn', { event: 'invoice.payment_failed', status: 'warn', message: 'Card declined for cus_P4x9 (retry scheduled)', data: { attempt: 2 } }),
    hook(auth, 9 * HOUR + 50 * MINUTE, 'github_actions', 'deploy.rollback', 'fail', { event: 'deploy.rollback', status: 'fail', message: 'auth-service v3.8.1 rolled back after 503s', data: { sha: 'c41de07' } }),
    hook(auth, 6 * HOUR, 'custom', 'signature.rejected', 'fail', { rejected: 'MISMATCH' }, { signatureValid: false, responseStatus: 401 }),
    hook(gateway, 4 * HOUR, 'cron_heartbeat', 'backup.completed', 'ok', { event: 'backup.completed', status: 'ok', message: 'nightly snapshot 38.2 GB', data: { durationSec: 412 } }),
    hook(payments, 2 * HOUR, 'stripe', 'payout.paid', 'ok', { event: 'payout.paid', status: 'ok', message: 'Payout po_1Q8 settled' }),
    hook(gateway, 45 * MINUTE, 'github_actions', 'deploy.finished', 'ok', { event: 'deploy.finished', status: 'ok', message: 'api-gateway v2.14.1 rolled out to production', data: { sha: 'e07b3d2', durationSec: 171 } }),
    hook(staging, 12 * MINUTE, 'cron_heartbeat', 'vacuum.completed', 'ok', { event: 'vacuum.completed', status: 'ok', message: 'VACUUM ANALYZE finished in 41s' }),
  ];
  await db.insert(webhookEvents).values(webhookRows);

  return {
    status: 'seeded',
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    monitors: monitorIds.length,
    checks: checkCount,
    incidents: incidentCount,
    webhooks: webhookRows.length,
  };
}

/* -------------------------------------------------------------------------- */
/* CLI                                                                        */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') throw new Error('DATABASE_URL is not set (see apps/api/.env.example)');
  if (process.env.NODE_ENV === 'production' && !args.includes('--force')) {
    throw new Error('Refusing to seed demo data with NODE_ENV=production (pass --force if you really mean it)');
  }
  const targetArg = args.find((a) => a.startsWith('--target-base='))?.split('=')[1];
  const { connectDatabase } = await import('../db/client');
  const { db, close } = connectDatabase(url, { max: 2 });
  try {
    const result = await seedDemo(db, {
      reset: args.includes('--reset'),
      targetBase: targetArg ?? process.env.SEED_TARGET_BASE,
    });
    if (result.status === 'exists') {
      console.log(`Demo account ${result.email} already exists. Re-run with --reset to recreate it.`);
      return;
    }
    console.log(
      [
        `Seeded ${result.monitors} monitors, ${result.checks} checks (24h), ${result.incidents} resolved incidents, ${result.webhooks} webhook events.`,
        `Sign in with ${result.email} / ${result.password}`,
        'Start the API + worker (pnpm --filter api dev): the scheduler picks the monitors up and the SSL sweep inspects them.',
      ].join('\n'),
    );
  } finally {
    await close();
  }
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  // argv[1] uses backslashes on Windows and slashes elsewhere.
  return /[\\/]scripts[\\/]seed\.(ts|js|mjs)$/.test(entry);
})();

if (invokedDirectly) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
