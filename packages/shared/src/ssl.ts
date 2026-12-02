import { SSL_CRITICAL_DAYS, SSL_WARNING_DAYS, type Severity } from './enums';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days until the certificate expires (negative once expired), or null when unknown. */
export function sslDaysRemaining(sslExpiresAt: string | null, now: number): number | null {
  if (sslExpiresAt === null) return null;
  const expires = Date.parse(sslExpiresAt);
  if (Number.isNaN(expires)) return null;
  return Math.floor((expires - now) / DAY_MS);
}

/**
 * Alert tier for a certificate, or null when no alert is due.
 * `days_remaining <= 14` → WARNING, `<= 3` (including expired) → CRITICAL.
 */
export function sslAlertSeverity(daysRemaining: number | null): Severity | null {
  if (daysRemaining === null) return null;
  if (daysRemaining <= SSL_CRITICAL_DAYS) return 'CRITICAL';
  if (daysRemaining <= SSL_WARNING_DAYS) return 'WARNING';
  return null;
}

export type SslHealth = 'ok' | 'warning' | 'critical' | 'expired' | 'none';

/** Badge state for the UI; uses the same thresholds as the server-side alerting. */
export function sslHealth(sslExpiresAt: string | null, now: number): SslHealth {
  const days = sslDaysRemaining(sslExpiresAt, now);
  if (days === null) return 'none';
  if (days < 0) return 'expired';
  switch (sslAlertSeverity(days)) {
    case 'CRITICAL':
      return 'critical';
    case 'WARNING':
      return 'warning';
    case null:
      return 'ok';
  }
}
