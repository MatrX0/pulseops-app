import { connect, type PeerCertificate, type TLSSocket } from 'node:tls';
import { and, eq, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { SSL_RECHECK_HOURS, sslDaysRemaining } from '@pulseops/shared';
import type { Database } from '../db/client';
import { monitors, type MonitorRow } from '../db/schema';
import type { SslAlertEngine } from '../services/sslAlertEngine';
import type { EventBus } from '../services/redis-primitives';
import { createGuardedLookup, inspectTarget, type GuardOptions } from './ssrf';

/**
 * TLS/SSL certificate inspector.
 *
 * Opens a TLS handshake to the monitor's host, reads the peer certificate and
 * hangs up: no HTTP request is sent. It runs through the same two SSRF layers
 * as the HTTP poller (`inspectTarget` up front, the guarded DNS lookup at
 * connect time), so certificates can't be used to probe internal hosts.
 *
 * Verification is turned off for the handshake on purpose: an expired or
 * mis-issued certificate is exactly what we need to read. Trust problems are
 * reported via `authorized` / `authorizationError` instead.
 */

export interface CertificateInfo {
  subject: string | null;
  issuer: string | null;
  validFrom: Date;
  validTo: Date;
  /** Whole days until `validTo` (negative once expired). */
  daysRemaining: number;
  /** True when the chain verifies against Node's CA store for this hostname. */
  authorized: boolean;
  authorizationError: string | null;
  fingerprint256: string;
}

export type InspectionResult =
  | { ok: true; certificate: CertificateInfo }
  | { ok: false; reason: 'NOT_HTTPS' | 'BLOCKED' | 'DNS' | 'TLS' | 'TIMEOUT'; message: string };

export type CertificateInspector = (url: string) => Promise<InspectionResult>;

export interface InspectorOptions extends GuardOptions {
  timeoutMs?: number;
  /** Clock for `daysRemaining`; tests pin it. */
  now?: () => number;
}

const firstValue = (v: string | string[] | undefined): string | null => {
  if (v === undefined) return null;
  const s = Array.isArray(v) ? v[0] : v;
  return s === undefined || s === '' ? null : s;
};

/** `CN=api.example.com` for the subject, `Let's Encrypt R11` style for the issuer. */
function describeName(name: PeerCertificate['subject'] | undefined, prefer: 'CN' | 'issuer'): string | null {
  if (name === undefined || name === null) return null;
  const record = name as unknown as Record<string, string | string[] | undefined>;
  const cn = firstValue(record.CN);
  const org = firstValue(record.O);
  if (prefer === 'CN') return cn ?? org;
  if (org !== null && cn !== null && org !== cn) return `${org} ${cn}`;
  return org ?? cn;
}

export function toCertificateInfo(
  cert: Pick<PeerCertificate, 'subject' | 'issuer' | 'valid_from' | 'valid_to' | 'fingerprint256'>,
  socket: { authorized: boolean; authorizationError?: Error | string | null },
  now: number,
): CertificateInfo | null {
  const validTo = new Date(cert.valid_to);
  const validFrom = new Date(cert.valid_from);
  if (Number.isNaN(validTo.getTime())) return null;
  const authError = socket.authorizationError;
  return {
    subject: describeName(cert.subject, 'CN'),
    issuer: describeName(cert.issuer, 'issuer'),
    validFrom,
    validTo,
    daysRemaining: sslDaysRemaining(validTo.toISOString(), now) ?? 0,
    authorized: socket.authorized,
    authorizationError: authError === undefined || authError === null ? null : String(authError),
    fingerprint256: cert.fingerprint256,
  };
}

export function createCertificateInspector(options: InspectorOptions = {}): CertificateInspector {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const now = options.now ?? Date.now;
  const guard: GuardOptions = { resolver: options.resolver, isBlocked: options.isBlocked };

  return async (target) => {
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      return { ok: false, reason: 'NOT_HTTPS', message: 'Not a valid URL' };
    }
    if (url.protocol !== 'https:') return { ok: false, reason: 'NOT_HTTPS', message: 'Only https:// monitors have certificates' };

    // Layer 1: reject internal destinations before any socket exists.
    const verdict = await inspectTarget(url, guard);
    if (!verdict.ok) {
      return { ok: false, reason: verdict.reason === 'DNS' ? 'DNS' : 'BLOCKED', message: verdict.message };
    }

    const host = url.hostname.replace(/^\[|\]$/g, '');
    const isIp = verdict.addresses.length === 1 && verdict.addresses[0]?.address === host;

    return new Promise<InspectionResult>((resolve) => {
      let settled = false;
      // connect() only emits events asynchronously, so wiring listeners after it is safe.
      const socket: TLSSocket = connect({
        host,
        port: url.port === '' ? 443 : Number(url.port),
        // SNI must not be an IP literal (RFC 6066).
        servername: isIp ? undefined : host,
        // Layer 2: the IP actually dialled is re-checked (DNS rebinding).
        lookup: createGuardedLookup(guard),
        rejectUnauthorized: false,
        ALPNProtocols: ['http/1.1'],
      });
      const finish = (result: InspectionResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        resolve(result);
      };
      const timer = setTimeout(
        () => finish({ ok: false, reason: 'TIMEOUT', message: `No TLS handshake within ${timeoutMs}ms` }),
        timeoutMs,
      );
      socket.once('secureConnect', () => {
        const cert = socket.getPeerCertificate();
        if (Object.keys(cert).length === 0) {
          finish({ ok: false, reason: 'TLS', message: 'Server presented no certificate' });
          return;
        }
        const info = toCertificateInfo(cert, socket, now());
        finish(
          info === null
            ? { ok: false, reason: 'TLS', message: 'Certificate has an unreadable expiry date' }
            : { ok: true, certificate: info },
        );
      });
      socket.once('error', (err: NodeJS.ErrnoException) => {
        const blocked = err.code === 'ESSRFBLOCKED';
        finish({ ok: false, reason: blocked ? 'BLOCKED' : 'TLS', message: err.message });
      });
    });
  };
}

/* -------------------------------------------------------------------------- */
/* Inspection runs                                                            */
/* -------------------------------------------------------------------------- */

export interface SslRunnerDeps {
  db: Database;
  inspect: CertificateInspector;
  alerts: SslAlertEngine;
  bus: EventBus;
  log: FastifyBaseLogger;
}

/**
 * Inspects one monitor, stores the certificate on the monitor row, streams it
 * to the app and lets the SSL alert engine decide about incidents.
 *
 * A failed inspection keeps the last known certificate and only bumps
 * `ssl_checked_at`, so an unreachable host is retried after the normal 12h
 * window instead of on every sweep (its outage is the HTTP poller's job).
 */
export async function runSslInspection(deps: SslRunnerDeps, monitor: MonitorRow): Promise<InspectionResult> {
  const checkedAt = new Date();
  const result = await deps.inspect(monitor.url);

  if (!result.ok) {
    if (result.reason === 'NOT_HTTPS') {
      // The monitor moved off HTTPS: forget the old certificate and close its incident.
      await deps.db
        .update(monitors)
        .set({ sslExpiresAt: null, sslSubject: null, sslIssuer: null, sslCheckedAt: checkedAt })
        .where(eq(monitors.id, monitor.id));
      await deps.alerts.clear(monitor, 'Monitor no longer uses HTTPS');
    } else {
      await deps.db.update(monitors).set({ sslCheckedAt: checkedAt }).where(eq(monitors.id, monitor.id));
      deps.log.info({ monitorId: monitor.id, reason: result.reason, message: result.message }, 'ssl inspection failed');
    }
    return result;
  }

  const cert = result.certificate;
  await deps.db
    .update(monitors)
    .set({ sslExpiresAt: cert.validTo, sslSubject: cert.subject, sslIssuer: cert.issuer, sslCheckedAt: checkedAt })
    .where(eq(monitors.id, monitor.id));
  await deps.bus.publish(monitor.userId, {
    type: 'monitor.ssl',
    monitorId: monitor.id,
    sslExpiresAt: cert.validTo.toISOString(),
    sslSubject: cert.subject,
    sslIssuer: cert.issuer,
    sslCheckedAt: checkedAt.toISOString(),
  });
  deps.log.debug({ monitorId: monitor.id, daysRemaining: cert.daysRemaining, issuer: cert.issuer }, 'ssl inspected');
  await deps.alerts.process(monitor, cert);
  return result;
}

/** HTTPS, not paused, and never inspected or last inspected over `SSL_RECHECK_HOURS` ago. */
export async function findMonitorsDueForSsl(db: Database, now: Date = new Date(), limit = 500): Promise<MonitorRow[]> {
  const staleBefore = new Date(now.getTime() - SSL_RECHECK_HOURS * 60 * 60 * 1000);
  return db
    .select()
    .from(monitors)
    .where(
      and(
        ne(monitors.currentStatus, 'PAUSED'),
        sql`${monitors.url} ILIKE 'https://%'`,
        or(isNull(monitors.sslCheckedAt), lt(monitors.sslCheckedAt, staleBefore)),
      ),
    )
    .orderBy(sql`${monitors.sslCheckedAt} ASC NULLS FIRST`)
    .limit(limit);
}

/** Inspects every due monitor with a small concurrency cap; returns how many ran. */
export async function sweepSslCertificates(deps: SslRunnerDeps, options: { concurrency?: number; now?: Date } = {}) {
  const due = await findMonitorsDueForSsl(deps.db, options.now);
  const concurrency = Math.max(1, options.concurrency ?? 4);
  let next = 0;
  let failed = 0;
  const lane = async () => {
    for (let i = next++; i < due.length; i = next++) {
      const monitor = due[i];
      if (monitor === undefined) continue;
      try {
        const result = await runSslInspection(deps, monitor);
        if (!result.ok) failed += 1;
      } catch (err) {
        failed += 1;
        deps.log.error({ err, monitorId: monitor.id }, 'ssl inspection crashed');
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, lane));
  return { inspected: due.length, failed };
}
