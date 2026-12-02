import type { AuthUser, CheckInterval, CheckResult, Incident, Monitor, WebhookEvent } from '@pulseops/shared';
import type { CheckResultRow, IncidentRow, MonitorRow, UserRow, WebhookEventRow } from './schema';

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => (d === null ? null : iso(d));

export function toAuthUser(row: Pick<UserRow, 'id' | 'email' | 'createdAt'>): AuthUser {
  return { id: row.id, email: row.email, createdAt: iso(row.createdAt) };
}

/** Database row → public DTO. `webhookSecret` is deliberately dropped. */
export function toMonitor(row: MonitorRow): Monitor {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    url: row.url,
    method: row.method,
    // The table CHECK constraint guarantees one of 30 / 60 / 300.
    intervalSec: row.intervalSec as CheckInterval,
    timeoutMs: row.timeoutMs,
    expectedStatus: row.expectedStatus,
    failureThreshold: row.failureThreshold,
    recoveryThreshold: row.recoveryThreshold,
    currentStatus: row.currentStatus,
    sslExpiresAt: isoOrNull(row.sslExpiresAt),
    sslSubject: row.sslSubject,
    sslIssuer: row.sslIssuer,
    sslCheckedAt: isoOrNull(row.sslCheckedAt),
    createdAt: iso(row.createdAt),
  };
}

export function toCheckResult(row: CheckResultRow): CheckResult {
  return {
    id: row.id,
    monitorId: row.monitorId,
    statusCode: row.statusCode,
    latencyMs: row.latencyMs,
    isSuccess: row.isSuccess,
    errorCategory: row.errorCategory,
    errorMessage: row.errorMessage,
    checkedAt: iso(row.checkedAt),
  };
}

export function toIncident(row: IncidentRow, monitor: Pick<MonitorRow, 'name' | 'failureThreshold'>): Incident {
  return {
    id: row.id,
    monitorId: row.monitorId,
    monitorName: monitor.name,
    kind: row.kind,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    cause: row.cause,
    confirmedFailures: row.confirmedFailures,
    failureThreshold: monitor.failureThreshold,
    startedAt: iso(row.startedAt),
    acknowledgedAt: isoOrNull(row.acknowledgedAt),
    resolvedAt: isoOrNull(row.resolvedAt),
    durationSec: row.durationSec,
    timeline: row.timeline,
  };
}

export function toWebhookEvent(row: WebhookEventRow, monitorName: string): WebhookEvent {
  return {
    id: row.id,
    monitorId: row.monitorId,
    monitorName,
    source: row.source,
    event: row.event,
    status: row.status,
    signatureValid: row.signatureValid,
    responseStatus: row.responseStatus,
    payload: row.payload,
    receivedAt: iso(row.receivedAt),
  };
}
