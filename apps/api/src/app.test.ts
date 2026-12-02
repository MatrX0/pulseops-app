import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, ChecksPage, Monitor, MonitorSummary } from '@pulseops/shared';
import { API_PREFIX } from './app';
import { createHarness, HTTP_503, OK, type Harness } from './test/harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

describe('auth', () => {
  it('registers, logs in and returns the current user', async () => {
    const register = await h.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/register`,
      payload: { email: '  Ada@Example.COM ', password: 'correct-horse' },
    });
    expect(register.statusCode).toBe(201);
    expect(register.json<AuthResponse>().user.email).toBe('ada@example.com');

    const login = await h.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { email: 'ada@example.com', password: 'correct-horse' },
    });
    expect(login.statusCode).toBe(200);
    const { token } = login.json<AuthResponse>();

    const me = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/auth/me`, headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email: 'ada@example.com' });
    expect(me.json()).not.toHaveProperty('passwordHash');
  });

  it('rejects duplicate emails, bad passwords and weak input', async () => {
    const payload = { email: 'grace@example.com', password: 'correct-horse' };
    await h.app.inject({ method: 'POST', url: `${API_PREFIX}/auth/register`, payload });
    const dup = await h.app.inject({ method: 'POST', url: `${API_PREFIX}/auth/register`, payload });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toEqual({ error: { code: 'EMAIL_TAKEN', message: expect.any(String) } });

    const wrong = await h.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { ...payload, password: 'nope' },
    });
    expect(wrong.statusCode).toBe(401);
    const unknown = await h.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/login`,
      payload: { email: 'nobody@example.com', password: 'whatever' },
    });
    expect(unknown.json()).toEqual(wrong.json()); // same answer: no account enumeration

    const weak = await h.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/register`,
      payload: { email: 'not-an-email', password: 'short' },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('protects routes behind a bearer token', async () => {
    for (const url of ['/monitors', '/incidents', '/webhooks', '/stream']) {
      expect((await h.app.inject({ method: 'GET', url: `${API_PREFIX}${url}` })).statusCode, url).toBe(401);
    }
    const forged = await h.app.inject({
      method: 'GET',
      url: `${API_PREFIX}/monitors`,
      headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad' },
    });
    expect(forged.statusCode).toBe(401);
  });
});

describe('monitors', () => {
  it('creates a monitor with defaults, schedules it and hides the webhook secret', async () => {
    const { auth } = await h.signUp();
    const monitor = await h.createMonitor(auth);
    expect(monitor).toMatchObject({
      name: 'Auth API',
      method: 'GET',
      intervalSec: 30,
      timeoutMs: 5000,
      expectedStatus: 200,
      failureThreshold: 3,
      recoveryThreshold: 2,
      currentStatus: 'UNKNOWN',
    });
    expect(monitor).not.toHaveProperty('webhookSecret');
    expect(h.scheduler.scheduled.get(monitor.id)).toBe(30);
  });

  it('validates input with the shared schema', async () => {
    const { auth } = await h.signUp();
    const res = await h.addMonitor(auth, { url: 'ftp://example.com', intervalSec: 45 });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    'http://127.0.0.1:4000',
    'http://localhost/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/',
    'https://sneaky.example/', // resolves to 10.0.0.8
  ])('refuses to save internal target %s', async (url) => {
    const { auth } = await h.signUp();
    const res = await h.addMonitor(auth, { url });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('TARGET_BLOCKED');
  });

  it('lists only the caller’s monitors, with live summaries', async () => {
    const alice = await h.signUp();
    const bob = await h.signUp();
    const created = await h.createMonitor(alice.auth);
    await h.createMonitor(bob.auth, { name: 'Bob API' });

    await h.trigger(alice.auth, created.id, OK);
    await h.trigger(alice.auth, created.id, HTTP_503);

    const list = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors`, headers: alice.auth });
    expect(list.statusCode).toBe(200);
    const summaries = list.json<MonitorSummary[]>();
    expect(summaries.map((m) => m.name)).toEqual(['Auth API']);
    expect(summaries[0]).toMatchObject({
      currentStatus: 'DEGRADED',
      uptime24h: 50,
      lastStatusCode: 503,
      consecutiveFailures: 1,
      sparkline: [
        { latencyMs: 87, isSuccess: true },
        { latencyMs: 140, isSuccess: false },
      ],
    });
  });

  it('returns 404 for another user’s monitor on every route', async () => {
    const owner = await h.signUp();
    const intruder = await h.signUp();
    const { id } = await h.createMonitor(owner.auth);
    const routes = [
      ['GET', `/monitors/${id}`],
      ['PATCH', `/monitors/${id}`],
      ['DELETE', `/monitors/${id}`],
      ['GET', `/monitors/${id}/checks`],
      ['GET', `/monitors/${id}/metrics`],
      ['GET', `/monitors/${id}/webhook`],
      ['POST', `/monitors/${id}/trigger`],
    ] as const;
    for (const [method, path] of routes) {
      const res = await h.app.inject({
        method,
        url: `${API_PREFIX}${path}`,
        headers: intruder.auth,
        ...(method === 'PATCH' ? { payload: { name: 'pwned' } } : {}),
      });
      expect(res.statusCode, `${method} ${path}`).toBe(404);
    }
  });

  it('updates, pauses, resumes and deletes, keeping the scheduler in step', async () => {
    const { auth } = await h.signUp();
    const { id } = await h.createMonitor(auth);

    const renamed = await h.app.inject({
      method: 'PATCH',
      url: `${API_PREFIX}/monitors/${id}`,
      headers: auth,
      payload: { name: 'Auth API v2', intervalSec: 300 },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json<Monitor>()).toMatchObject({ name: 'Auth API v2', intervalSec: 300 });
    expect(h.scheduler.scheduled.get(id)).toBe(300);

    const paused = await h.app.inject({ method: 'PATCH', url: `${API_PREFIX}/monitors/${id}`, headers: auth, payload: { paused: true } });
    expect(paused.json<Monitor>().currentStatus).toBe('PAUSED');
    expect(h.scheduler.scheduled.has(id)).toBe(false);
    const blocked = await h.app.inject({ method: 'POST', url: `${API_PREFIX}/monitors/${id}/trigger`, headers: auth });
    expect(blocked.statusCode).toBe(409);

    const resumed = await h.app.inject({ method: 'PATCH', url: `${API_PREFIX}/monitors/${id}`, headers: auth, payload: { paused: false } });
    expect(resumed.json<Monitor>().currentStatus).toBe('UNKNOWN');
    expect(h.scheduler.scheduled.get(id)).toBe(300);

    const internal = await h.app.inject({
      method: 'PATCH',
      url: `${API_PREFIX}/monitors/${id}`,
      headers: auth,
      payload: { url: 'http://192.168.1.1/' },
    });
    expect(internal.statusCode).toBe(422);
    const empty = await h.app.inject({ method: 'PATCH', url: `${API_PREFIX}/monitors/${id}`, headers: auth, payload: {} });
    expect(empty.statusCode).toBe(400);

    const removed = await h.app.inject({ method: 'DELETE', url: `${API_PREFIX}/monitors/${id}`, headers: auth });
    expect(removed.statusCode).toBe(204);
    expect(h.scheduler.scheduled.has(id)).toBe(false);
    expect((await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${id}`, headers: auth })).statusCode).toBe(404);
  });

  it('stores triggered checks and pages through them newest first', async () => {
    const { auth } = await h.signUp();
    const { id } = await h.createMonitor(auth);

    const timeout = { ...HTTP_503, statusCode: null, latencyMs: 5000, errorCategory: 'TIMEOUT' as const, errorMessage: 'UND_ERR_HEADERS_TIMEOUT' };
    const first = await h.trigger(auth, id, timeout);
    expect(first.json()).toMatchObject({ monitorId: id, statusCode: null, isSuccess: false, errorCategory: 'TIMEOUT' });
    for (let i = 0; i < 4; i++) await h.trigger(auth, id, { ...OK, latencyMs: 120 });

    const res1 = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${id}/checks?limit=3`, headers: auth });
    expect(res1.statusCode).toBe(200);
    const page1 = res1.json<ChecksPage>();
    expect(page1.items).toHaveLength(3);
    expect(page1.nextCursor).not.toBeNull();
    const times = page1.items.map((c) => Date.parse(c.checkedAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const res2 = await h.app.inject({
      method: 'GET',
      url: `${API_PREFIX}/monitors/${id}/checks?limit=3&before=${encodeURIComponent(page1.nextCursor ?? '')}`,
      headers: auth,
    });
    const page2 = res2.json<ChecksPage>();
    expect(page2.items.length).toBeGreaterThan(0);
    expect(page2.items.every((c) => Date.parse(c.checkedAt) < Date.parse(page1.items[2]!.checkedAt))).toBe(true);

    const metrics = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${id}/metrics?range=24h`, headers: auth });
    expect(metrics.statusCode).toBe(200);
    expect(metrics.json()).toMatchObject({ totalChecks: 5, failedChecks: 1, p50: 120, uptimePct: 80 });
  });

  it('exposes the webhook signing details to the owner only', async () => {
    const { auth } = await h.signUp();
    const { id } = await h.createMonitor(auth);
    const res = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${id}/webhook`, headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      monitorId: id,
      signatureHeader: 'x-pulseops-signature',
      monitorHeader: 'x-pulseops-monitor',
      toleranceSec: 300,
    });
    expect(res.json().secret).toMatch(/^[\w-]{40,}$/);
  });

  it('rejects malformed ids and query strings', async () => {
    const { auth } = await h.signUp();
    expect((await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/not-a-uuid`, headers: auth })).statusCode).toBe(400);
    const { id } = await h.createMonitor(auth);
    expect(
      (await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${id}/checks?limit=0`, headers: auth })).statusCode,
    ).toBe(400);
  });
});

describe('rate limiting', () => {
  it('throttles repeated login attempts per IP', async () => {
    const strict = await createHarness({ authRateLimitPerMinute: 3 });
    const attempt = () =>
      strict.app.inject({
        method: 'POST',
        url: `${API_PREFIX}/auth/login`,
        payload: { email: 'nobody@example.com', password: 'guess' },
      });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await attempt()).statusCode);
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect((await attempt()).json().error.code).toBe('RATE_LIMITED');
    await strict.close();
  });
});

describe('platform', () => {
  it('allows browser preflights for every method the API uses', async () => {
    const res = await h.app.inject({
      method: 'OPTIONS',
      url: `${API_PREFIX}/monitors/00000000-0000-4000-8000-000000000000`,
      headers: {
        origin: 'http://localhost:8081',
        'access-control-request-method': 'PATCH',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
    expect(res.headers['access-control-allow-methods']).toContain('DELETE');
  });

  it('reports health and unknown routes', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ status: 'ok' });
    const missing = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/nope` });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('ROUTE_NOT_FOUND');
  });
});
