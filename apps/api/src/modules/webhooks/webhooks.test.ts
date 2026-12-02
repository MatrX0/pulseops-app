import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WebhookEndpoint, WebhookPage } from '@pulseops/shared';
import { API_PREFIX } from '../../app';
import { createHarness, type Harness } from '../../test/harness';
import { computeSignature, signatureHeader, verifySignature } from './signature';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h.close();
});

const now = () => Math.floor(Date.now() / 1000);

async function setup() {
  const user = await h.signUp();
  const monitor = await h.createMonitor(user.auth);
  const endpoint = (
    await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors/${monitor.id}/webhook`, headers: user.auth })
  ).json<WebhookEndpoint>();

  const send = (options: { body: string; signature?: string; source?: string; monitorId?: string }) =>
    h.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/webhooks/${options.source ?? 'github_actions'}`,
      headers: {
        'content-type': 'application/json',
        'x-pulseops-monitor': options.monitorId ?? monitor.id,
        ...(options.signature === undefined ? {} : { 'x-pulseops-signature': options.signature }),
      },
      payload: options.body,
    });

  const list = async (query = '') =>
    (await h.app.inject({ method: 'GET', url: `${API_PREFIX}/webhooks${query}`, headers: user.auth })).json<WebhookPage>();

  return { user, monitor, secret: endpoint.secret, send, list };
}

const deployFailed = JSON.stringify({
  event: 'workflow_run.completed',
  status: 'fail',
  message: 'e2e-checkout failed on main',
  data: { workflow: 'deploy-production', conclusion: 'failure', run_id: 9182736 },
});

describe('POST /webhooks/:source — HMAC-SHA256', () => {
  it('3a. accepts a correctly signed request and stores it', async () => {
    const w = await setup();
    const res = await w.send({ body: deployFailed, signature: signatureHeader(w.secret, deployFailed) });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ id: expect.any(String), receivedAt: expect.any(String) });

    const page = await w.list();
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      monitorId: w.monitor.id,
      monitorName: 'Auth API',
      source: 'github_actions',
      event: 'workflow_run.completed',
      status: 'fail',
      signatureValid: true,
      responseStatus: 202,
      payload: { data: { run_id: 9182736 } },
    });
    expect(h.bus.published.some((p) => p.userId === w.user.userId && p.event.type === 'webhook.received')).toBe(true);
  });

  it('3b. rejects a tampered body with 401', async () => {
    const w = await setup();
    const signature = signatureHeader(w.secret, deployFailed);
    const tampered = deployFailed.replace('"fail"', '"ok"');
    const res = await w.send({ body: tampered, signature });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_SIGNATURE');
  });

  it('3c. rejects a stale timestamp with 401, even with a valid MAC', async () => {
    const w = await setup();
    const sixMinutesAgo = now() - 6 * 60;
    const res = await w.send({ body: deployFailed, signature: signatureHeader(w.secret, deployFailed, sixMinutesAgo) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('STALE_TIMESTAMP');

    const future = now() + 6 * 60;
    expect((await w.send({ body: deployFailed, signature: signatureHeader(w.secret, deployFailed, future) })).statusCode).toBe(401);
  });

  it('rejects a replay of an already accepted request', async () => {
    const w = await setup();
    const signature = signatureHeader(w.secret, deployFailed);
    expect((await w.send({ body: deployFailed, signature })).statusCode).toBe(202);
    const replay = await w.send({ body: deployFailed, signature });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('REPLAYED');
  });

  it('rejects missing, malformed and wrong-secret signatures', async () => {
    const w = await setup();
    expect((await w.send({ body: deployFailed })).statusCode).toBe(401);
    expect((await w.send({ body: deployFailed, signature: 'sha256=abc' })).statusCode).toBe(401);
    expect((await w.send({ body: deployFailed, signature: signatureHeader('not-the-secret', deployFailed) })).statusCode).toBe(401);
  });

  it('gives an unknown monitor the same 401 as a bad signature', async () => {
    const w = await setup();
    const res = await w.send({
      body: deployFailed,
      signature: signatureHeader(w.secret, deployFailed),
      monitorId: '00000000-0000-4000-8000-000000000000',
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.message).toBe('Signature verification failed');
  });

  it('validates the verified body and the source', async () => {
    const w = await setup();
    const bad = JSON.stringify({ event: 'deploy', status: 'exploded' });
    expect((await w.send({ body: bad, signature: signatureHeader(w.secret, bad) })).statusCode).toBe(422);
    expect((await w.send({ body: deployFailed, signature: signatureHeader(w.secret, deployFailed), source: 'jenkins' })).statusCode).toBe(400);
  });

  it('records rejected attempts without their unverified payload', async () => {
    const w = await setup();
    await w.send({ body: deployFailed, signature: signatureHeader('wrong', deployFailed) });
    const rejected = await w.list('?severity=rejected');
    expect(rejected.items).toHaveLength(1);
    expect(rejected.items[0]).toMatchObject({ signatureValid: false, responseStatus: 401, payload: { rejected: 'MISMATCH' } });
    expect(JSON.stringify(rejected.items[0]!.payload)).not.toContain('deploy-production');
  });
});

describe('GET /webhooks — search and severity', () => {
  it('filters by severity and full-text search, scoped to the caller', async () => {
    const w = await setup();
    const events = [
      { event: 'heartbeat', status: 'ok', data: { job: 'nightly-db-backup' } },
      { event: 'queue.depth', status: 'warn', data: { queue: 'emails', depth: 1840 } },
      { event: 'deploy.finished', status: 'fail', message: 'rollback triggered' },
    ];
    for (const e of events) {
      const body = JSON.stringify(e);
      expect((await w.send({ body, signature: signatureHeader(w.secret, body), source: 'cron_heartbeat' })).statusCode).toBe(202);
    }

    expect((await w.list()).items).toHaveLength(3);
    expect((await w.list('?severity=warn')).items.map((i) => i.event)).toEqual(['queue.depth']);
    expect((await w.list('?q=backup')).items.map((i) => i.event)).toEqual(['heartbeat']);
    expect((await w.list('?q=rollback')).items.map((i) => i.event)).toEqual(['deploy.finished']);
    expect((await w.list('?q=100%25')).items).toHaveLength(0); // LIKE wildcards are escaped

    const page = await w.list('?limit=2');
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();

    const stranger = await h.signUp();
    const theirs = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/webhooks`, headers: stranger.auth });
    expect(theirs.json<WebhookPage>().items).toHaveLength(0);
  });
});

describe('verifySignature', () => {
  const secret = 's3cr3t';
  const body = Buffer.from('{"event":"x","status":"ok"}');

  it('uses the documented scheme', () => {
    const t = 1_733_100_000;
    expect(computeSignature(secret, t, body)).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySignature({ secret, header: signatureHeader(secret, body, t), rawBody: body, nowSec: t + 299 }).ok).toBe(true);
    expect(verifySignature({ secret, header: signatureHeader(secret, body, t), rawBody: body, nowSec: t + 301 })).toEqual({
      ok: false,
      reason: 'STALE',
    });
  });

  it('accepts any matching v1 (secret rotation) and rejects junk', () => {
    const t = now();
    const header = `t=${t},v1=${'0'.repeat(64)},v1=${computeSignature(secret, t, body)}`;
    expect(verifySignature({ secret, header, rawBody: body }).ok).toBe(true);
    expect(verifySignature({ secret, header: `t=${t}`, rawBody: body })).toEqual({ ok: false, reason: 'MALFORMED' });
    expect(verifySignature({ secret, header: undefined, rawBody: body })).toEqual({ ok: false, reason: 'MISSING' });
  });
});
