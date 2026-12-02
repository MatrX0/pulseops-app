import { describe, expect, it } from 'vitest';
import { categorizeCheck, computeMonitorMetrics, percentile, uptimePercent } from './metrics';
import { sslAlertSeverity, sslDaysRemaining, sslHealth } from './ssl';
import { createMonitorInputSchema, inboundWebhookBodySchema, pushDataSchema, registerPushTokenInputSchema } from './schemas';
import type { CheckResult } from './schemas';

const MONITOR_ID = '6f1c2b0e-8a43-4f7e-9d61-0c2b8e5a1f00';

function check(id: number, minutesAgo: number, now: number, ok: boolean, latencyMs: number): CheckResult {
  return {
    id,
    monitorId: MONITOR_ID,
    statusCode: ok ? 200 : 503,
    latencyMs,
    isSuccess: ok,
    errorCategory: ok ? null : 'UNEXPECTED_STATUS',
    errorMessage: ok ? null : 'Status 503',
    checkedAt: new Date(now - minutesAgo * 60_000).toISOString(),
  };
}

describe('percentile', () => {
  it('returns null for empty input', () => {
    expect(percentile([], 50)).toBeNull();
  });
  it('interpolates between ranks', () => {
    expect(percentile([10, 20, 30, 40], 50)).toBe(25);
    expect(percentile([100], 95)).toBe(100);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBeCloseTo(9.55);
  });
});

describe('uptimePercent', () => {
  it('counts successes', () => {
    expect(uptimePercent([{ isSuccess: true }, { isSuccess: false }])).toBe(50);
    expect(uptimePercent([])).toBe(100);
  });
});

describe('categorizeCheck', () => {
  it.each([
    [{ statusCode: 200, errorMessage: null }, '2xx'],
    [{ statusCode: 301, errorMessage: null }, '3xx'],
    [{ statusCode: 404, errorMessage: 'Status 404' }, '4xx'],
    [{ statusCode: 502, errorMessage: 'Status 502' }, '5xx'],
    [{ statusCode: null, errorMessage: 'ETIMEDOUT' }, 'timeout'],
    [{ statusCode: null, errorMessage: 'ECONNREFUSED' }, 'error'],
  ] as const)('%o → %s', (input, expected) => {
    expect(categorizeCheck(input)).toBe(expected);
  });
});

describe('computeMonitorMetrics', () => {
  it('ignores checks outside the range and failed latencies', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    const results = [
      check(1, 10, now, true, 100),
      check(2, 20, now, true, 200),
      check(3, 30, now, false, 5000),
      check(4, 60 * 25, now, true, 9999), // outside 24h
    ];
    const m = computeMonitorMetrics(MONITOR_ID, results, '24h', now, 24);
    expect(m.totalChecks).toBe(3);
    expect(m.failedChecks).toBe(1);
    expect(m.p50).toBe(150);
    expect(m.uptimePct).toBeCloseTo(66.67, 1);
    expect(m.series).toHaveLength(24);
    expect(m.series.reduce((n, b) => n + b.checks, 0)).toBe(3);
  });
});

describe('ssl', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  it('computes remaining days and health', () => {
    expect(sslDaysRemaining('2026-12-06T00:00:00Z', now)).toBe(5);
    expect(sslHealth('2026-12-06T00:00:00Z', now)).toBe('warning');
    expect(sslHealth('2027-02-01T00:00:00Z', now)).toBe('ok');
    expect(sslHealth('2026-11-30T00:00:00Z', now)).toBe('expired');
    expect(sslHealth(null, now)).toBe('none');
    expect(sslHealth('2026-12-03T00:00:00Z', now)).toBe('critical');
    expect(sslDaysRemaining('not a date', now)).toBeNull();
  });

  it('maps days remaining to alert tiers at the 14 / 3 day boundaries', () => {
    expect(sslAlertSeverity(null)).toBeNull();
    expect(sslAlertSeverity(90)).toBeNull();
    expect(sslAlertSeverity(15)).toBeNull();
    expect(sslAlertSeverity(14)).toBe('WARNING');
    expect(sslAlertSeverity(4)).toBe('WARNING');
    expect(sslAlertSeverity(3)).toBe('CRITICAL');
    expect(sslAlertSeverity(0)).toBe('CRITICAL');
    expect(sslAlertSeverity(-2)).toBe('CRITICAL');
  });
});

describe('schemas', () => {
  it('applies monitor defaults and rejects non-http URLs', () => {
    const parsed = createMonitorInputSchema.parse({ name: 'Auth', url: 'https://api.example.com/health' });
    expect(parsed).toMatchObject({ method: 'GET', intervalSec: 60, timeoutMs: 5000, failureThreshold: 3, recoveryThreshold: 2 });
    expect(createMonitorInputSchema.safeParse({ name: 'x', url: 'ftp://example.com' }).success).toBe(false);
    expect(createMonitorInputSchema.safeParse({ name: 'x', url: 'https://a.io', intervalSec: 45 }).success).toBe(false);
  });
  it('validates inbound webhook bodies', () => {
    expect(inboundWebhookBodySchema.safeParse({ event: 'deploy', status: 'fail' }).success).toBe(true);
    expect(inboundWebhookBodySchema.safeParse({ event: '', status: 'boom' }).success).toBe(false);
  });
});

describe('push contracts', () => {
  it('accepts Expo push tokens and rejects anything else', () => {
    const ok = (pushToken: string) => registerPushTokenInputSchema.safeParse({ pushToken, platform: 'ios' }).success;
    expect(ok('ExponentPushToken[xXyY_12-ab]')).toBe(true);
    expect(ok('ExpoPushToken[abc123]')).toBe(true);
    expect(ok('fcm:raw-device-token')).toBe(false);
    expect(ok('ExponentPushToken[]')).toBe(false);
    expect(registerPushTokenInputSchema.safeParse({ pushToken: 'ExpoPushToken[a]', platform: 'web' }).success).toBe(false);
  });

  it('only deep-links into the app scheme', () => {
    const base = { category: 'CRITICAL', incidentId: MONITOR_ID, monitorId: MONITOR_ID };
    expect(pushDataSchema.safeParse({ ...base, url: `pulseops://incident/${MONITOR_ID}` }).success).toBe(true);
    expect(pushDataSchema.safeParse({ ...base, url: 'https://evil.example' }).success).toBe(false);
    expect(pushDataSchema.safeParse({ ...base, category: 'INFO', url: 'pulseops://x' }).success).toBe(false);
  });
});
