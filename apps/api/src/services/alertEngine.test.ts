import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Incident, Monitor } from '@pulseops/shared';
import { API_PREFIX } from '../app';
import { incidents } from '../db/schema';
import { createHarness, HTTP_503, OK, type Harness } from '../test/harness';

/*
 * Every check goes through the real path: POST /trigger → runner → AlertEngine
 * → Postgres (PGlite). Streak counters use the in-memory twin of the Redis
 * implementation; `redis-primitives.test.ts` covers the Redis version.
 */

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

async function setup(thresholds: { failureThreshold?: number; recoveryThreshold?: number } = {}) {
  const user = await h.signUp();
  const monitor = await h.createMonitor(user.auth, thresholds);
  const check = (ok: boolean) => h.trigger(user.auth, monitor.id, ok ? OK : HTTP_503);
  const status = async () =>
    (await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${monitor.id}`, headers: user.auth })).json<Monitor>()
      .currentStatus;
  const incidentRows = () => h.db.select().from(incidents).where(eq(incidents.monitorId, monitor.id));
  const listIncidents = async () =>
    (
      await h.app.inject({ method: 'GET', url: `${API_PREFIX}/incidents?monitorId=${monitor.id}`, headers: user.auth })
    ).json<Incident[]>();
  return { user, monitor, check, status, incidentRows, listIncidents };
}

describe('AlertEngine — flap prevention', () => {
  it('1. a single transient failure degrades the monitor but opens no incident', async () => {
    const m = await setup();
    await m.check(true);
    expect(await m.status()).toBe('UP');

    await m.check(false);
    expect(await m.status()).toBe('DEGRADED');
    expect(await m.incidentRows()).toHaveLength(0);

    await m.check(true);
    expect(await m.status()).toBe('UP');
    expect(await m.incidentRows()).toHaveLength(0);
    expect(h.notifications.filter((n) => n.monitorId === m.monitor.id)).toHaveLength(0);
  });

  it('2a. three consecutive failures open exactly ONE incident (default threshold 3)', async () => {
    const m = await setup();
    expect(m.monitor.failureThreshold).toBe(3);

    await m.check(false);
    await m.check(false);
    expect(await m.status()).toBe('DEGRADED');
    expect(await m.incidentRows()).toHaveLength(0);

    await m.check(false);
    expect(await m.status()).toBe('DOWN');

    // Further failures extend the same outage, never a second incident.
    await m.check(false);
    await m.check(false);
    const rows = await m.incidentRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      severity: 'CRITICAL',
      status: 'OPEN',
      cause: 'HTTP 503',
      confirmedFailures: 3,
      summary: 'HTTP 503 — 3 consecutive failures',
    });
    expect(rows[0]!.timeline.map((e) => e.type)).toEqual(['CHECK_FAILED', 'CHECK_FAILED', 'CHECK_FAILED', 'OPENED', 'NOTIFIED']);

    const alerts = h.notifications.filter((n) => n.monitorId === m.monitor.id);
    expect(alerts.map((a) => a.category)).toEqual(['CRITICAL']);
    expect(h.bus.published.filter((p) => p.event.type === 'incident.opened' && p.userId === m.user.userId)).toHaveLength(1);
  });

  it('2b. two consecutive successes resolve it and record the downtime', async () => {
    const m = await setup();
    for (let i = 0; i < 3; i++) await m.check(false);
    expect(await m.status()).toBe('DOWN');

    // One good answer is not a recovery.
    await m.check(true);
    expect(await m.status()).toBe('DOWN');
    expect((await m.incidentRows())[0]?.status).toBe('OPEN');

    // A failure in between restarts the recovery streak.
    await m.check(false);
    await m.check(true);
    expect(await m.status()).toBe('DOWN');

    await m.check(true);
    expect(await m.status()).toBe('UP');
    const [row] = await m.incidentRows();
    expect(row).toMatchObject({ status: 'RESOLVED' });
    expect(row?.resolvedAt).not.toBeNull();
    expect(row?.durationSec).toBeGreaterThanOrEqual(0);
    expect(row?.durationSec).toBe(Math.round((row!.resolvedAt!.getTime() - row!.startedAt.getTime()) / 1000));
    expect(row?.timeline.at(-1)).toMatchObject({ type: 'RESOLVED' });

    const [dto] = await m.listIncidents();
    expect(dto).toMatchObject({ status: 'RESOLVED', durationSec: row?.durationSec, failureThreshold: 3 });
    expect(h.notifications.filter((n) => n.monitorId === m.monitor.id).map((a) => a.category)).toEqual(['CRITICAL', 'RESOLVED']);
  });

  it('a later outage opens a new incident, but the cooldown suppresses a second page', async () => {
    const m = await setup({ failureThreshold: 2, recoveryThreshold: 1 });
    for (const ok of [false, false, true, false, false]) await m.check(ok);

    const rows = (await m.incidentRows()).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
    expect(rows.map((r) => r.status)).toEqual(['RESOLVED', 'OPEN']);
    expect(rows[1]!.timeline.at(-1)).toMatchObject({ type: 'NOTIFIED', detail: expect.stringMatching(/cooldown/) });
    expect(h.notifications.filter((n) => n.monitorId === m.monitor.id).map((a) => a.category)).toEqual(['CRITICAL', 'RESOLVED']);
  });

  it('the database refuses a second open CRITICAL incident for one monitor', async () => {
    const m = await setup();
    const base = { monitorId: m.monitor.id, severity: 'CRITICAL' as const, summary: 's', cause: 'c' };
    await h.db.insert(incidents).values(base);
    await expect(h.db.insert(incidents).values(base)).rejects.toThrow();
  });

  it('pausing resets the streak so a resumed monitor starts fresh', async () => {
    const m = await setup();
    await m.check(false);
    await m.check(false);
    const patch = (paused: boolean) =>
      h.app.inject({ method: 'PATCH', url: `${API_PREFIX}/monitors/${m.monitor.id}`, headers: m.user.auth, payload: { paused } });
    await patch(true);
    await patch(false);

    await m.check(false);
    expect(await m.status()).toBe('DEGRADED'); // 1 failure, not 3
    expect(await m.incidentRows()).toHaveLength(0);
  });

  it('acknowledging is idempotent and refused once resolved', async () => {
    const m = await setup({ failureThreshold: 1, recoveryThreshold: 1 });
    await m.check(false);
    const [open] = await m.listIncidents();
    const ack = () =>
      h.app.inject({ method: 'POST', url: `${API_PREFIX}/incidents/${open!.id}/acknowledge`, headers: m.user.auth });

    const first = await ack();
    expect(first.statusCode).toBe(200);
    expect(first.json<Incident>()).toMatchObject({ status: 'ACKNOWLEDGED', acknowledgedAt: expect.any(String) });
    expect((await ack()).json<Incident>().timeline.filter((e) => e.type === 'ACKNOWLEDGED')).toHaveLength(1);

    await m.check(true);
    expect((await ack()).statusCode).toBe(409);

    const stranger = await h.signUp();
    const peek = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/incidents/${open!.id}`, headers: stranger.auth });
    expect(peek.statusCode).toBe(404);
  });
});
