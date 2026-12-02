import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import {
  computeMonitorMetrics,
  RANGE_MS,
  type ChecksPage,
  type ChecksQuery,
  type CreateMonitorPayload,
  type MetricsRange,
  type MonitorMetrics,
  type MonitorSummary,
  type UpdateMonitorInput,
} from '@pulseops/shared';
import type { Database } from '../../db/client';
import { toCheckResult, toMonitor } from '../../db/mappers';
import { checkResults, monitors, type MonitorRow } from '../../db/schema';
import { notFound, unprocessable } from '../../lib/http-error';
import { inspectTarget, type GuardOptions } from '../../worker/ssrf';

const DAY_MS = 24 * 60 * 60 * 1000;
const SPARKLINE_LENGTH = 24;
const METRIC_BUCKETS: Record<MetricsRange, number> = { '24h': 48, '7d': 56 };

/**
 * Rejects internal targets when a monitor is saved, so users get immediate
 * feedback. Unresolvable hosts are allowed (a service may not be live yet);
 * the poller records those checks as DNS_ERROR. The poller re-validates every
 * request regardless of what happened here.
 */
export async function assertTargetAllowed(url: string, guard: GuardOptions): Promise<void> {
  const verdict = await inspectTarget(url, guard);
  if (!verdict.ok && verdict.reason !== 'DNS') {
    throw unprocessable('TARGET_BLOCKED', `${verdict.message}. PulseOps only probes public addresses.`);
  }
}

export async function getOwnedMonitor(db: Database, userId: string, monitorId: string): Promise<MonitorRow> {
  const [row] = await db
    .select()
    .from(monitors)
    .where(and(eq(monitors.id, monitorId), eq(monitors.userId, userId)))
    .limit(1);
  // 404 (not 403) for other users' monitors: don't confirm the id exists.
  if (row === undefined) throw notFound('Monitor');
  return row;
}

/** Adds 24h uptime, the latest result and a sparkline to each monitor. */
export async function summarize(db: Database, rows: readonly MonitorRow[], now = Date.now()): Promise<MonitorSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const uptimeRows = await db
    .select({
      monitorId: checkResults.monitorId,
      total: sql<number>`count(*)`.mapWith(Number),
      ok: sql<number>`count(*) filter (where ${checkResults.isSuccess})`.mapWith(Number),
    })
    .from(checkResults)
    .where(and(inArray(checkResults.monitorId, ids), gte(checkResults.checkedAt, new Date(now - DAY_MS))))
    .groupBy(checkResults.monitorId);
  const uptime = new Map(uptimeRows.map((u) => [u.monitorId, u]));

  // One indexed `ORDER BY checked_at DESC LIMIT n` per monitor beats a window over the whole table.
  const recent = await Promise.all(
    ids.map((id) =>
      db
        .select()
        .from(checkResults)
        .where(eq(checkResults.monitorId, id))
        .orderBy(desc(checkResults.checkedAt), desc(checkResults.id))
        .limit(SPARKLINE_LENGTH),
    ),
  );

  return rows.map((row, i) => {
    const latestFirst = recent[i] ?? [];
    const last = latestFirst[0];
    const stats = uptime.get(row.id);
    let consecutiveFailures = 0;
    for (const check of latestFirst) {
      if (check.isSuccess) break;
      consecutiveFailures += 1;
    }
    return {
      ...toMonitor(row),
      uptime24h: stats === undefined || stats.total === 0 ? 100 : (stats.ok / stats.total) * 100,
      lastLatencyMs: last?.latencyMs ?? null,
      lastStatusCode: last?.statusCode ?? null,
      lastCheckedAt: last === undefined ? null : last.checkedAt.toISOString(),
      consecutiveFailures,
      sparkline: [...latestFirst].reverse().map((c) => ({ latencyMs: c.latencyMs, isSuccess: c.isSuccess })),
    };
  });
}

export async function listMonitors(db: Database, userId: string): Promise<MonitorSummary[]> {
  const rows = await db.select().from(monitors).where(eq(monitors.userId, userId)).orderBy(asc(monitors.createdAt));
  return summarize(db, rows);
}

export async function createMonitor(db: Database, userId: string, input: CreateMonitorPayload): Promise<MonitorRow> {
  const [row] = await db
    .insert(monitors)
    .values({ ...input, userId, webhookSecret: randomBytes(32).toString('base64url') })
    .returning();
  if (row === undefined) throw new Error('Monitor insert returned no row');
  return row;
}

export async function updateMonitor(
  db: Database,
  existing: MonitorRow,
  patch: UpdateMonitorInput,
): Promise<MonitorRow> {
  const { paused, ...fields } = patch;
  const currentStatus =
    paused === undefined
      ? existing.currentStatus
      : paused
        ? 'PAUSED'
        : existing.currentStatus === 'PAUSED'
          ? 'UNKNOWN'
          : existing.currentStatus;

  // A new URL means a different certificate: forget the old one until the inspector reports.
  const urlChanged = fields.url !== undefined && fields.url !== existing.url;
  const sslReset = urlChanged ? { sslExpiresAt: null, sslSubject: null, sslIssuer: null, sslCheckedAt: null } : {};

  const [row] = await db
    .update(monitors)
    .set({ ...fields, ...sslReset, currentStatus, updatedAt: new Date() })
    .where(eq(monitors.id, existing.id))
    .returning();
  if (row === undefined) throw notFound('Monitor');
  return row;
}

export async function deleteMonitor(db: Database, monitorId: string): Promise<void> {
  await db.delete(monitors).where(eq(monitors.id, monitorId));
}

/** Newest-first keyset pagination over `(monitor_id, checked_at DESC)`. */
export async function listChecks(db: Database, monitorId: string, query: ChecksQuery): Promise<ChecksPage> {
  const rows = await db
    .select()
    .from(checkResults)
    .where(
      and(
        eq(checkResults.monitorId, monitorId),
        query.before === undefined ? undefined : lt(checkResults.checkedAt, new Date(query.before)),
      ),
    )
    .orderBy(desc(checkResults.checkedAt), desc(checkResults.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toCheckResult),
    nextCursor: rows.length > query.limit && last !== undefined ? last.checkedAt.toISOString() : null,
  };
}

export async function getMetrics(
  db: Database,
  monitorId: string,
  range: MetricsRange,
  now = Date.now(),
): Promise<MonitorMetrics> {
  const rows = await db
    .select()
    .from(checkResults)
    .where(and(eq(checkResults.monitorId, monitorId), gte(checkResults.checkedAt, new Date(now - RANGE_MS[range]))))
    .orderBy(asc(checkResults.checkedAt));
  return computeMonitorMetrics(monitorId, rows.map(toCheckResult), range, now, METRIC_BUCKETS[range]);
}
