import { describe, expect, it } from 'vitest';
import type { Incident } from '@pulseops/shared';
import { openedNotice, updatedNotice } from './notices';

const base: Incident = {
  id: '0b8f5a8e-3c1d-4c3e-9a51-2f4d6e7a8b90',
  monitorId: '6f1c2b0e-8a43-4f7e-9d61-0c2b8e5a1f00',
  monitorName: 'Auth API',
  kind: 'AVAILABILITY',
  severity: 'CRITICAL',
  status: 'OPEN',
  summary: 'HTTP 503 — 3 consecutive failures',
  cause: 'HTTP 503',
  confirmedFailures: 3,
  failureThreshold: 3,
  startedAt: '2026-12-02T10:00:00.000Z',
  acknowledgedAt: null,
  resolvedAt: null,
  durationSec: null,
  timeline: [],
};
const ssl: Incident = { ...base, kind: 'SSL_EXPIRY', severity: 'WARNING', summary: 'Certificate expires in 9 days', cause: 'SSL expires 2026-12-11', confirmedFailures: 0 };

describe('stream notices', () => {
  it('pages outages as critical and certificates by tier', () => {
    expect(openedNotice(base)).toMatchObject({ kind: 'critical', title: 'Auth API is down' });
    expect(openedNotice(ssl)).toMatchObject({ kind: 'warning', title: 'Auth API: certificate expiring', body: 'Certificate expires in 9 days' });
    expect(openedNotice({ ...ssl, severity: 'CRITICAL' })).toMatchObject({ kind: 'critical', title: 'Auth API: certificate critical' });
  });

  it('announces resolution once and SSL escalation, nothing else', () => {
    const resolved = { ...base, status: 'RESOLVED' as const, resolvedAt: '2026-12-02T10:05:00.000Z' };
    expect(updatedNotice(base, resolved)).toMatchObject({ kind: 'recovered', title: 'Auth API recovered' });
    expect(updatedNotice(resolved, resolved)).toBeNull();
    expect(updatedNotice(undefined, resolved)).toBeNull();
    expect(updatedNotice(ssl, { ...ssl, severity: 'CRITICAL' })).toMatchObject({ kind: 'critical' });
    expect(updatedNotice(ssl, { ...ssl, summary: 'Certificate expires in 8 days' })).toBeNull();
    expect(updatedNotice(base, { ...base, status: 'ACKNOWLEDGED' })).toBeNull();
  });
});
