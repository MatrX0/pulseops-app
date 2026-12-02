import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import {
  decideTransition,
  type AlertEffect,
  type IncidentEvent,
  type MonitorStatus,
} from '@pulseops/shared';
import type { Database } from '../db/client';
import { toIncident } from '../db/mappers';
import { checkResults, incidents, monitors, type CheckResultRow, type IncidentRow, type MonitorRow } from '../db/schema';
import { isUniqueViolation } from '../lib/pg-errors';
import type { AlertNotifier } from './notifications';
import type { EventBus, OnceStore, StreakCounters } from './redis-primitives';


export interface AlertEngineDeps {
  db: Database;
  streaks: StreakCounters;
  /** Holds `alert:cooldown:{monitorId}` so one outage doesn't page twice. */
  once: OnceStore;
  bus: EventBus;
  notifier: AlertNotifier;
  log: FastifyBaseLogger;
  cooldownSec?: number;
}

export interface AlertOutcome {
  previousStatus: MonitorStatus;
  status: MonitorStatus;
  effect: AlertEffect;
  incidentId: string | null;
}

/** Short, human root cause for the incident card: `HTTP 503`, `Timeout > 5000ms`. */
export function causeOf(
  check: Pick<CheckResultRow, 'statusCode' | 'errorCategory' | 'errorMessage'>,
  monitor: Pick<MonitorRow, 'timeoutMs' | 'expectedStatus'>,
): string {
  switch (check.errorCategory) {
    case 'UNEXPECTED_STATUS': {
      const code = `HTTP ${check.statusCode ?? '???'}`;
      // "HTTP 503" speaks for itself; "HTTP 200" only makes sense next to what was expected.
      return monitor.expectedStatus === 200 ? code : `${code} (expected ${monitor.expectedStatus})`;
    }
    case 'TIMEOUT':
      return `Timeout > ${monitor.timeoutMs}ms`;
    case 'DNS_ERROR':
      return 'DNS lookup failed';
    case 'TLS_ERROR':
      return 'TLS handshake failed';
    case 'CONNECTION_REFUSED':
      return 'Connection refused';
    case 'SSRF_BLOCKED':
      return 'Target resolves to an internal address';
    case 'TOO_MANY_REDIRECTS':
      return 'Too many redirects';
    case 'NETWORK_ERROR':
      return 'Network error';
    case null:
      return check.statusCode === null ? 'Check failed' : `HTTP ${check.statusCode}`;
  }
}

const appendTimeline = (events: IncidentEvent[]) =>
  sql`${incidents.timeline} || ${JSON.stringify(events)}::jsonb`;

/**
 * Flap-prevention alert engine (CLAUDE.md guardrail 2).
 *
 * Streak counters live in Redis (atomic INCR); the transition itself is the
 * shared pure `decideTransition`, so the mobile demo behaves identically.
 * Postgres guarantees at most one open CRITICAL incident per monitor.
 */
export class AlertEngine {
  private readonly cooldownSec: number;

  constructor(private readonly deps: AlertEngineDeps) {
    this.cooldownSec = deps.cooldownSec ?? 10 * 60;
  }

  async process(monitorId: string, check: CheckResultRow): Promise<AlertOutcome | null> {
    const { db } = this.deps;
    const streak = await this.deps.streaks.record(monitorId, check.isSuccess);

    const [monitor] = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
    if (monitor === undefined) return null;

    const [open] = await db
      .select()
      .from(incidents)
      .where(and(eq(incidents.monitorId, monitorId), eq(incidents.kind, 'AVAILABILITY'), ne(incidents.status, 'RESOLVED')))
      .limit(1);

    const transition = decideTransition(
      { status: monitor.currentStatus, hasOpenIncident: open !== undefined, isSuccess: check.isSuccess, ...streak },
      monitor,
    );

    if (transition.status !== monitor.currentStatus) {
      // Guarded on the old value: a concurrent pause wins over a late probe result.
      const updated = await db
        .update(monitors)
        .set({ currentStatus: transition.status, updatedAt: new Date() })
        .where(and(eq(monitors.id, monitorId), eq(monitors.currentStatus, monitor.currentStatus)))
        .returning({ id: monitors.id });
      if (updated.length > 0) {
        await this.deps.bus.publish(monitor.userId, {
          type: 'monitor.status',
          monitorId,
          status: transition.status,
          previousStatus: monitor.currentStatus,
          at: check.checkedAt.toISOString(),
        });
      }
    }

    let incidentId: string | null = open?.id ?? null;
    if (transition.effect.type === 'INCIDENT_OPENED') {
      incidentId = await this.openIncident(monitor, check, transition.effect.consecutiveFailures);
    } else if (transition.effect.type === 'INCIDENT_RESOLVED' && open !== undefined) {
      await this.resolveIncident(monitor, open, check, transition.effect.consecutiveSuccesses);
    }

    return { previousStatus: monitor.currentStatus, status: transition.status, effect: transition.effect, incidentId };
  }

  private async openIncident(monitor: MonitorRow, check: CheckResultRow, failures: number): Promise<string | null> {
    const { db, bus } = this.deps;
    const cause = causeOf(check, monitor);
    const streak = (
      await db
        .select()
        .from(checkResults)
        .where(eq(checkResults.monitorId, monitor.id))
        .orderBy(desc(checkResults.checkedAt), desc(checkResults.id))
        .limit(Math.min(failures, 10))
    ).reverse();

    const timeline: IncidentEvent[] = streak.map((c, i) => ({
      type: 'CHECK_FAILED',
      at: c.checkedAt.toISOString(),
      detail: `${causeOf(c, monitor)} on check ${i + 1} of ${monitor.failureThreshold}`,
    }));
    timeline.push({
      type: 'OPENED',
      at: check.checkedAt.toISOString(),
      detail: `${failures} consecutive failures, monitor marked DOWN`,
    });

    let row: IncidentRow | undefined;
    try {
      [row] = await db
        .insert(incidents)
        .values({
          monitorId: monitor.id,
          kind: 'AVAILABILITY',
          severity: 'CRITICAL',
          status: 'OPEN',
          summary: `${cause} — ${failures} consecutive failures`,
          cause,
          confirmedFailures: failures,
          startedAt: check.checkedAt,
          timeline,
        })
        .returning();
    } catch (err) {
      // Another worker opened it first: that one owns the notification.
      if (isUniqueViolation(err)) return null;
      throw err;
    }
    if (row === undefined) return null;

    const notified = await this.deps.once.claim(`alert:cooldown:${monitor.id}`, this.cooldownSec);
    if (notified) {
      await this.deps.notifier.notify({
        category: 'CRITICAL',
        userId: monitor.userId,
        monitorId: monitor.id,
        incidentId: row.id,
        title: `${monitor.name} is down`,
        body: `${cause} on ${failures} consecutive checks`,
      });
    }
    const event: IncidentEvent = {
      type: 'NOTIFIED',
      at: new Date().toISOString(),
      detail: notified ? 'Critical alert sent' : 'Alert suppressed, monitor is in alert cooldown',
    };
    [row] = await db.update(incidents).set({ timeline: appendTimeline([event]) }).where(eq(incidents.id, row.id)).returning();
    if (row !== undefined) await bus.publish(monitor.userId, { type: 'incident.opened', incident: toIncident(row, monitor) });
    return row?.id ?? null;
  }

  private async resolveIncident(monitor: MonitorRow, open: IncidentRow, check: CheckResultRow, successes: number) {
    const resolvedAt = check.checkedAt;
    const durationSec = Math.max(0, Math.round((resolvedAt.getTime() - open.startedAt.getTime()) / 1000));
    const event: IncidentEvent = {
      type: 'RESOLVED',
      at: resolvedAt.toISOString(),
      detail: `${successes} consecutive successful checks, monitor back UP`,
    };
    const [row] = await this.deps.db
      .update(incidents)
      .set({ status: 'RESOLVED', resolvedAt, durationSec, timeline: appendTimeline([event]) })
      .where(and(eq(incidents.id, open.id), ne(incidents.status, 'RESOLVED')))
      .returning();
    if (row === undefined) return; // resolved concurrently

    await this.deps.notifier.notify({
      category: 'RESOLVED',
      userId: monitor.userId,
      monitorId: monitor.id,
      incidentId: row.id,
      title: `${monitor.name} recovered`,
      body: `Back up after ${Math.round(durationSec / 60)} min of downtime`,
    });
    await this.deps.bus.publish(monitor.userId, { type: 'incident.updated', incident: toIncident(row, monitor) });
  }

  /** Forget streaks when a monitor is paused, resumed or deleted. */
  async reset(monitorId: string): Promise<void> {
    await this.deps.streaks.reset(monitorId);
  }
}
