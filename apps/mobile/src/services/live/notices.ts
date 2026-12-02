import type { Incident } from '@pulseops/shared';
import type { AlertNotice } from '../data-source';

/*
 * In-app banners raised from the SSE stream. Same categories as the server's
 * push notifications: CRITICAL (down / cert ≤ 3d), WARNING (cert ≤ 14d), RESOLVED.
 */

/** Banner for a newly opened incident: outages page as critical, certificates by their tier. */
export function openedNotice(incident: Incident): Omit<AlertNotice, 'id'> {
  if (incident.kind === 'SSL_EXPIRY') {
    return {
      kind: incident.severity === 'CRITICAL' ? 'critical' : 'warning',
      title: `${incident.monitorName}: certificate ${incident.severity === 'CRITICAL' ? 'critical' : 'expiring'}`,
      body: incident.summary,
      incidentId: incident.id,
      at: incident.startedAt,
    };
  }
  return {
    kind: 'critical',
    title: `${incident.monitorName} is down`,
    body: `${incident.cause} on ${incident.confirmedFailures} consecutive checks`,
    incidentId: incident.id,
    at: incident.startedAt,
  };
}

/** Banner for an incident change worth interrupting for: resolution or an SSL escalation. */
export function updatedNotice(before: Incident | undefined, after: Incident): Omit<AlertNotice, 'id'> | null {
  if (after.status === 'RESOLVED' && before !== undefined && before.status !== 'RESOLVED') {
    return {
      kind: 'recovered',
      title: after.kind === 'SSL_EXPIRY' ? `${after.monitorName}: certificate OK` : `${after.monitorName} recovered`,
      body: after.kind === 'SSL_EXPIRY' ? 'Certificate renewed' : 'Service is responding normally again',
      incidentId: after.id,
      at: after.resolvedAt ?? new Date().toISOString(),
    };
  }
  if (after.kind === 'SSL_EXPIRY' && before?.severity === 'WARNING' && after.severity === 'CRITICAL') {
    return openedNotice(after);
  }
  return null;
}
