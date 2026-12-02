import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { SSL_WARNING_DAYS, sslAlertSeverity, type IncidentEvent, type Severity } from '@pulseops/shared';
import type { Database } from '../db/client';
import { toIncident } from '../db/mappers';
import { incidents, type IncidentRow, type MonitorRow } from '../db/schema';
import { isUniqueViolation } from '../lib/pg-errors';
import type { CertificateInfo } from '../worker/sslInspector';
import type { AlertNotifier } from './notifications';
import type { EventBus, OnceStore } from './redis-primitives';

export interface SslAlertEngineDeps {
  db: Database;
  once: OnceStore;
  bus: EventBus;
  notifier: AlertNotifier;
  log: FastifyBaseLogger;
}

export type SslAlertAction = 'NONE' | 'OPENED' | 'ESCALATED' | 'UPDATED' | 'RESOLVED';

const RANK: Record<Severity, number> = { WARNING: 1, CRITICAL: 2 };
/** Once-keys outlive any certificate's warning window, so a tier pages once per certificate. */
const NOTIFY_ONCE_TTL_SEC = 45 * 24 * 60 * 60;

const appendTimeline = (events: IncidentEvent[]) =>
  sql`${incidents.timeline} || ${JSON.stringify(events)}::jsonb`;

const day = (d: Date) => d.toISOString().slice(0, 10);

export function describeExpiry(days: number): string {
  if (days < 0) return `Certificate expired ${-days} day${days === -1 ? '' : 's'} ago`;
  if (days === 0) return 'Certificate expires today';
  return `Certificate expires in ${days} day${days === 1 ? '' : 's'}`;
}

/**
 * SSL expiry alerting with deduplication.
 *
 *   days > 14        no incident (an open one resolves: certificate renewed)
 *   days ≤ 14        one WARNING incident per monitor (kind SSL_EXPIRY)
 *   days ≤ 3         the same incident escalates in place to CRITICAL
 *
 * Every inspection refreshes the incident summary, but a push goes out at most
 * once per (monitor, tier, certificate): guarded by the incident's severity in
 * Postgres and an `alert:ssl:{monitorId}:{tier}:{validTo}` once-key in Redis.
 * A renewed certificate has a new `validTo`, so it can alert again next cycle.
 */
export class SslAlertEngine {
  constructor(private readonly deps: SslAlertEngineDeps) {}

  private async findOpen(monitorId: string): Promise<IncidentRow | undefined> {
    const [open] = await this.deps.db
      .select()
      .from(incidents)
      .where(and(eq(incidents.monitorId, monitorId), eq(incidents.kind, 'SSL_EXPIRY'), ne(incidents.status, 'RESOLVED')))
      .limit(1);
    return open;
  }

  async process(monitor: MonitorRow, cert: CertificateInfo): Promise<SslAlertAction> {
    const severity = sslAlertSeverity(cert.daysRemaining);
    const open = await this.findOpen(monitor.id);

    if (severity === null) {
      if (open === undefined) return 'NONE';
      await this.resolve(monitor, open, `Certificate renewed, valid until ${day(cert.validTo)} (${cert.daysRemaining} days)`);
      return 'RESOLVED';
    }

    const summary = describeExpiry(cert.daysRemaining);
    const cause = `SSL expires ${day(cert.validTo)}`;

    if (open === undefined) {
      const opened = await this.open(monitor, cert, severity, summary, cause);
      return opened ? 'OPENED' : 'NONE';
    }

    if (RANK[severity] > RANK[open.severity]) {
      const event: IncidentEvent = {
        type: 'ESCALATED',
        at: new Date().toISOString(),
        detail: `${summary}: escalated from ${open.severity} to ${severity}`,
      };
      const [row] = await this.deps.db
        .update(incidents)
        .set({ severity, summary, cause, timeline: appendTimeline([event]) })
        .where(and(eq(incidents.id, open.id), ne(incidents.status, 'RESOLVED')))
        .returning();
      if (row === undefined) return 'NONE';
      await this.notifyOnce(monitor, row, cert, severity, summary);
      return 'ESCALATED';
    }

    // Same tier (or a new certificate that is still inside the window): keep the card current, stay quiet.
    if (open.summary !== summary || open.cause !== cause) {
      const [row] = await this.deps.db
        .update(incidents)
        .set({ summary, cause })
        .where(eq(incidents.id, open.id))
        .returning();
      if (row !== undefined) await this.deps.bus.publish(monitor.userId, { type: 'incident.updated', incident: toIncident(row, monitor) });
      return 'UPDATED';
    }
    return 'NONE';
  }

  /** Resolves an open SSL incident without a new certificate (monitor switched to plain HTTP). */
  async clear(monitor: MonitorRow, detail: string): Promise<void> {
    const open = await this.findOpen(monitor.id);
    if (open !== undefined) await this.resolve(monitor, open, detail);
  }

  private async open(
    monitor: MonitorRow,
    cert: CertificateInfo,
    severity: Severity,
    summary: string,
    cause: string,
  ): Promise<boolean> {
    const now = new Date();
    const issuer = cert.issuer ?? 'unknown issuer';
    const timeline: IncidentEvent[] = [
      {
        type: 'OPENED',
        at: now.toISOString(),
        detail: `${summary} (${cert.subject ?? 'certificate'}, issued by ${issuer}; warning window ${SSL_WARNING_DAYS} days)`,
      },
    ];
    let row: IncidentRow | undefined;
    try {
      [row] = await this.deps.db
        .insert(incidents)
        .values({
          monitorId: monitor.id,
          kind: 'SSL_EXPIRY',
          severity,
          status: 'OPEN',
          summary,
          cause,
          confirmedFailures: 0,
          startedAt: now,
          timeline,
        })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) return false; // a concurrent sweep opened it and owns the push
      throw err;
    }
    if (row === undefined) return false;
    await this.notifyOnce(monitor, row, cert, severity, summary, 'incident.opened');
    return true;
  }

  private async notifyOnce(
    monitor: MonitorRow,
    incident: IncidentRow,
    cert: CertificateInfo,
    severity: Severity,
    summary: string,
    streamType: 'incident.opened' | 'incident.updated' = 'incident.updated',
  ): Promise<void> {
    const key = `alert:ssl:${monitor.id}:${severity}:${cert.validTo.getTime()}`;
    const claimed = await this.deps.once.claim(key, NOTIFY_ONCE_TTL_SEC);
    if (claimed) {
      await this.deps.notifier.notify({
        category: severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
        userId: monitor.userId,
        monitorId: monitor.id,
        incidentId: incident.id,
        title: severity === 'CRITICAL' ? `${monitor.name}: certificate critical` : `${monitor.name}: certificate expiring`,
        body: `${summary} (${day(cert.validTo)})`,
      });
    }
    const event: IncidentEvent = {
      type: 'NOTIFIED',
      at: new Date().toISOString(),
      detail: claimed ? `${severity === 'CRITICAL' ? 'Critical' : 'Warning'} alert sent` : 'Alert already sent for this certificate',
    };
    const [row] = await this.deps.db
      .update(incidents)
      .set({ timeline: appendTimeline([event]) })
      .where(eq(incidents.id, incident.id))
      .returning();
    if (row !== undefined) await this.deps.bus.publish(monitor.userId, { type: streamType, incident: toIncident(row, monitor) });
  }

  private async resolve(monitor: MonitorRow, open: IncidentRow, detail: string): Promise<void> {
    const resolvedAt = new Date();
    const durationSec = Math.max(0, Math.round((resolvedAt.getTime() - open.startedAt.getTime()) / 1000));
    const event: IncidentEvent = { type: 'RESOLVED', at: resolvedAt.toISOString(), detail };
    const [row] = await this.deps.db
      .update(incidents)
      .set({ status: 'RESOLVED', resolvedAt, durationSec, timeline: appendTimeline([event]) })
      .where(and(eq(incidents.id, open.id), ne(incidents.status, 'RESOLVED')))
      .returning();
    if (row === undefined) return;
    await this.deps.notifier.notify({
      category: 'RESOLVED',
      userId: monitor.userId,
      monitorId: monitor.id,
      incidentId: row.id,
      title: `${monitor.name}: certificate OK`,
      body: detail,
    });
    await this.deps.bus.publish(monitor.userId, { type: 'incident.updated', incident: toIncident(row, monitor) });
    this.deps.log.info({ monitorId: monitor.id, incidentId: row.id }, 'ssl incident resolved');
  }
}
