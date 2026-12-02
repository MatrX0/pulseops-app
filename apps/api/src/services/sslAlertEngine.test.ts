import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Incident, StreamEvent } from '@pulseops/shared';
import { API_PREFIX } from '../app';
import { incidents, monitors, type MonitorRow } from '../db/schema';
import { createHarness, HTTP_503, type Harness } from '../test/harness';
import {
  findMonitorsDueForSsl,
  runSslInspection,
  sweepSslCertificates,
  type CertificateInfo,
  type CertificateInspector,
} from '../worker/sslInspector';
import type { AlertNotification } from './notifications';
import { describeExpiry, SslAlertEngine } from './sslAlertEngine';

const DAY = 24 * 60 * 60 * 1000;

let h: Harness;
let pushes: AlertNotification[];
let ssl: SslAlertEngine;

beforeAll(async () => {
  h = await createHarness();
  pushes = [];
  ssl = new SslAlertEngine({
    db: h.db,
    once: h.once,
    bus: h.bus,
    notifier: { notify: async (a) => void pushes.push(a) },
    log: h.log,
  });
});
afterAll(async () => {
  await h.close();
});

/** A certificate expiring `days` from now (fixed validTo per call unless given). */
const certIn = (days: number, validTo = new Date(Date.now() + days * DAY + 60_000)): CertificateInfo => ({
  subject: 'api.example.com',
  issuer: "Let's Encrypt R11",
  validFrom: new Date(Date.now() - 60 * DAY),
  validTo,
  daysRemaining: days,
  authorized: true,
  authorizationError: null,
  fingerprint256: 'AA',
});

async function setup(url = 'https://api.example.com/health') {
  const user = await h.signUp();
  const dto = await h.createMonitor(user.auth, { url });
  const [row] = await h.db.select().from(monitors).where(eq(monitors.id, dto.id));
  if (row === undefined) throw new Error('monitor row missing');
  const sslIncidents = () =>
    h.db.select().from(incidents).where(and(eq(incidents.monitorId, row.id), eq(incidents.kind, 'SSL_EXPIRY')));
  const pushesFor = () => pushes.filter((p) => p.monitorId === row.id).map((p) => p.category);
  return { user, row, sslIncidents, pushesFor };
}

describe('SslAlertEngine — thresholds and dedup', () => {
  it('stays quiet while more than 14 days remain', async () => {
    const m = await setup();
    expect(await ssl.process(m.row, certIn(15))).toBe('NONE');
    expect(await m.sslIncidents()).toHaveLength(0);
    expect(m.pushesFor()).toEqual([]);
  });

  it('opens ONE warning at 14 days, never re-pages on later polls, escalates once at 3 days, resolves on renewal', async () => {
    const m = await setup();
    const validTo = new Date(Date.now() + 14 * DAY + 60_000);

    expect(await ssl.process(m.row, certIn(14, validTo))).toBe('OPENED');
    let rows = await m.sslIncidents();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ severity: 'WARNING', status: 'OPEN', summary: 'Certificate expires in 14 days' });
    expect(m.pushesFor()).toEqual(['WARNING']);

    // Daily re-inspections inside the warning tier: card refreshes, no new push, no new incident.
    expect(await ssl.process(m.row, certIn(14, validTo))).toBe('NONE');
    expect(await ssl.process(m.row, certIn(9, validTo))).toBe('UPDATED');
    expect(await ssl.process(m.row, certIn(4, validTo))).toBe('UPDATED');
    rows = await m.sslIncidents();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.summary).toBe('Certificate expires in 4 days');
    expect(m.pushesFor()).toEqual(['WARNING']);

    // ≤ 3 days: same incident escalates in place and pages exactly once more.
    expect(await ssl.process(m.row, certIn(3, validTo))).toBe('ESCALATED');
    expect(await ssl.process(m.row, certIn(2, validTo))).toBe('UPDATED');
    expect(await ssl.process(m.row, certIn(1, validTo))).toBe('UPDATED');
    rows = await m.sslIncidents();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.severity).toBe('CRITICAL');
    expect(rows[0]?.timeline.map((e) => e.type)).toEqual(['OPENED', 'NOTIFIED', 'ESCALATED', 'NOTIFIED']);
    expect(m.pushesFor()).toEqual(['WARNING', 'CRITICAL']);

    // Renewed certificate: incident resolves with a RESOLVED push.
    expect(await ssl.process(m.row, certIn(89))).toBe('RESOLVED');
    rows = await m.sslIncidents();
    expect(rows[0]).toMatchObject({ status: 'RESOLVED' });
    expect(rows[0]?.resolvedAt).not.toBeNull();
    expect(m.pushesFor()).toEqual(['WARNING', 'CRITICAL', 'RESOLVED']);
  });

  it('starts straight at CRITICAL for a certificate first seen at ≤ 3 days (or expired)', async () => {
    const m = await setup();
    expect(await ssl.process(m.row, certIn(-2))).toBe('OPENED');
    const [row] = await m.sslIncidents();
    expect(row).toMatchObject({ severity: 'CRITICAL', summary: 'Certificate expired 2 days ago' });
    expect(m.pushesFor()).toEqual(['CRITICAL']);
  });

  it('coexists with an availability incident on the same monitor', async () => {
    const m = await setup();
    for (let i = 0; i < 3; i++) await h.trigger(m.user.auth, m.row.id, HTTP_503);
    expect(await ssl.process(m.row, certIn(2))).toBe('OPENED');
    const res = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/incidents?status=active&monitorId=${m.row.id}`, headers: m.user.auth });
    const open = res.json<Incident[]>();
    expect(open.map((i) => i.kind).sort()).toEqual(['AVAILABILITY', 'SSL_EXPIRY']);

    const onlySsl = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/incidents?kind=SSL_EXPIRY&monitorId=${m.row.id}`, headers: m.user.auth });
    expect(onlySsl.json<Incident[]>().map((i) => i.kind)).toEqual(['SSL_EXPIRY']);
  });

  it('does not page twice when two sweeps race on the same certificate', async () => {
    const m = await setup();
    const validTo = new Date(Date.now() + 10 * DAY + 60_000);
    const outcomes = await Promise.all([ssl.process(m.row, certIn(10, validTo)), ssl.process(m.row, certIn(10, validTo))]);
    expect(outcomes.filter((o) => o === 'OPENED')).toHaveLength(1);
    expect(await m.sslIncidents()).toHaveLength(1);
    expect(m.pushesFor()).toEqual(['WARNING']);
  });

  it('formats expiry summaries', () => {
    expect(describeExpiry(1)).toBe('Certificate expires in 1 day');
    expect(describeExpiry(0)).toBe('Certificate expires today');
    expect(describeExpiry(-1)).toBe('Certificate expired 1 day ago');
  });
});

describe('SSL inspection runs', () => {
  const fakeInspector =
    (days: number): CertificateInspector =>
    async (url) =>
      url.startsWith('https://')
        ? { ok: true, certificate: certIn(days) }
        : { ok: false, reason: 'NOT_HTTPS', message: 'Only https:// monitors have certificates' };

  it('stores the certificate on the monitor, streams it and exposes it in the API', async () => {
    const m = await setup();
    const events: StreamEvent[] = [];
    const unsubscribe = h.bus.subscribe(m.user.userId, (e) => events.push(e));
    await runSslInspection({ db: h.db, inspect: fakeInspector(40), alerts: ssl, bus: h.bus, log: h.log }, m.row);
    unsubscribe();

    const res = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${m.row.id}`, headers: m.user.auth });
    expect(res.json()).toMatchObject({ sslSubject: 'api.example.com', sslIssuer: "Let's Encrypt R11" });
    expect(res.json<{ sslExpiresAt: string | null }>().sslExpiresAt).not.toBeNull();
    expect(events.map((e) => e.type)).toContain('monitor.ssl');
  });

  it('only sweeps HTTPS monitors that are unpaused and stale (> 12h)', async () => {
    const fresh = await setup();
    const stale = await setup();
    const plain = await setup('http://plain.example.com/');
    const paused = await setup();
    const now = new Date();
    await h.db.update(monitors).set({ sslCheckedAt: new Date(now.getTime() - 60 * 60 * 1000) }).where(eq(monitors.id, fresh.row.id));
    await h.db.update(monitors).set({ sslCheckedAt: new Date(now.getTime() - 13 * 60 * 60 * 1000) }).where(eq(monitors.id, stale.row.id));
    await h.db.update(monitors).set({ currentStatus: 'PAUSED' }).where(eq(monitors.id, paused.row.id));

    const due = new Set((await findMonitorsDueForSsl(h.db, now)).map((r: MonitorRow) => r.id));
    expect(due.has(stale.row.id)).toBe(true);
    expect(due.has(fresh.row.id)).toBe(false);
    expect(due.has(plain.row.id)).toBe(false);
    expect(due.has(paused.row.id)).toBe(false);

    const outcome = await sweepSslCertificates({ db: h.db, inspect: fakeInspector(60), alerts: ssl, bus: h.bus, log: h.log });
    expect(outcome.inspected).toBeGreaterThanOrEqual(1);
    expect(outcome.failed).toBe(0);
    expect((await findMonitorsDueForSsl(h.db)).map((r) => r.id)).not.toContain(stale.row.id);
  });

  it('closes the SSL incident and clears certificate fields when a monitor moves to plain http', async () => {
    const m = await setup();
    const deps = { db: h.db, inspect: fakeInspector(5), alerts: ssl, bus: h.bus, log: h.log };
    await runSslInspection(deps, m.row);
    expect((await m.sslIncidents())[0]?.status).toBe('OPEN');

    const patched = await h.app.inject({
      method: 'PATCH',
      url: `${API_PREFIX}/monitors/${m.row.id}`,
      headers: m.user.auth,
      payload: { url: 'http://api.example.com/health' },
    });
    expect(patched.json()).toMatchObject({ sslExpiresAt: null, sslIssuer: null });
    expect(h.sslScheduler.requested).toContain(m.row.id);

    const [moved] = await h.db.select().from(monitors).where(eq(monitors.id, m.row.id));
    if (moved === undefined) throw new Error('monitor missing');
    await runSslInspection(deps, moved);
    expect((await m.sslIncidents())[0]?.status).toBe('RESOLVED');
  });

  it('queues an inspection for new HTTPS monitors only', async () => {
    const https = await setup();
    const plain = await setup('http://plain.example.com/');
    expect(h.sslScheduler.requested).toContain(https.row.id);
    expect(h.sslScheduler.requested).not.toContain(plain.row.id);
  });
});
