import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { streamEventSchema, type StreamEvent } from '@pulseops/shared';
import { API_PREFIX } from '../../app';
import { createHarness, HTTP_503, type Harness } from '../../test/harness';

let h: Harness;
let base = '';
beforeAll(async () => {
  h = await createHarness({ sseHeartbeatMs: 200 });
  await h.app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${(h.app.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await h.close();
});

/** Minimal SSE reader over fetch: yields parsed `data:` frames. */
async function openStream(token: string, signal: AbortSignal) {
  const res = await fetch(`${base}${API_PREFIX}/stream`, { headers: { authorization: `Bearer ${token}` }, signal });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const comments: string[] = [];
  async function next(): Promise<StreamEvent> {
    for (;;) {
      const boundary = buffer.indexOf('\n\n');
      if (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame.split('\n').find((l) => l.startsWith('data: '));
        if (data === undefined) {
          comments.push(frame);
          continue;
        }
        return streamEventSchema.parse(JSON.parse(data.slice(6)));
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      buffer += decoder.decode(value, { stream: true });
    }
  }
  return { res, next, comments };
}

describe('GET /stream (SSE)', () => {
  it('pushes the caller’s check, status and incident events in real time', async () => {
    const user = await h.signUp();
    const other = await h.signUp();
    const monitor = await h.createMonitor(user.auth, { failureThreshold: 1 });
    const theirs = await h.createMonitor(other.auth);

    const controller = new AbortController();
    const stream = await openStream(user.token, controller.signal);
    expect(stream.res.headers.get('content-type')).toContain('text/event-stream');
    expect((await stream.next()).type).toBe('ready');

    await h.trigger(other.auth, theirs.id, HTTP_503); // must not leak into this stream
    await h.trigger(user.auth, monitor.id, HTTP_503);

    const types: string[] = [];
    for (let i = 0; i < 3; i++) {
      const event = await stream.next();
      types.push(event.type);
      if (event.type === 'check.created') expect(event.check.monitorId).toBe(monitor.id);
      if (event.type === 'monitor.status') expect(event).toMatchObject({ monitorId: monitor.id, status: 'DOWN' });
      if (event.type === 'incident.opened') expect(event.incident).toMatchObject({ monitorId: monitor.id, cause: 'HTTP 503' });
    }
    expect(types).toEqual(['check.created', 'monitor.status', 'incident.opened']);
    controller.abort();
  });

  it('sends heartbeats and refuses anonymous clients', async () => {
    const user = await h.signUp();
    const controller = new AbortController();
    const stream = await openStream(user.token, controller.signal);
    await stream.next(); // ready
    await new Promise((r) => setTimeout(r, 450));
    const pending = stream.next().catch(() => null);
    await new Promise((r) => setTimeout(r, 50));
    expect(stream.comments.some((c) => c.includes('keep-alive'))).toBe(true);
    controller.abort();
    await pending;

    const anonymous = await fetch(`${base}${API_PREFIX}/stream`);
    expect(anonymous.status).toBe(401);
  });
});
