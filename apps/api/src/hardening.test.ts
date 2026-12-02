import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX } from './app';
import { loggerOptions, REDACT_PATHS } from './lib/logger';
import { createHarness, type Harness } from './test/harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ globalRateLimitPerMinute: 15 });
});
afterAll(async () => {
  await h.close();
});

describe('request ids', () => {
  it('echoes a well-formed x-request-id and mints one otherwise', async () => {
    const echoed = await h.app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': 'mobile-7f3a9c01' } });
    expect(echoed.headers['x-request-id']).toBe('mobile-7f3a9c01');

    const hostile = await h.app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': 'bad id\nINJECTED' } });
    expect(hostile.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('global rate limit', () => {
  it('caps each user separately and leaves /health alone', async () => {
    const alice = await h.signUp();
    const bob = await h.signUp();
    let last = 0;
    for (let i = 0; i < 16; i++) {
      last = (await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors`, headers: alice.auth })).statusCode;
    }
    expect(last).toBe(429);
    const limited = await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors`, headers: alice.auth });
    expect(limited.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });

    expect((await h.app.inject({ method: 'GET', url: `${API_PREFIX}/monitors`, headers: bob.auth })).statusCode).toBe(200);
    for (let i = 0; i < 20; i++) {
      expect((await h.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    }
  });
});

describe('structured logging', () => {
  it('emits JSON with service metadata and redacts secrets', () => {
    const lines: string[] = [];
    const options = loggerOptions({ NODE_ENV: 'production', LOG_LEVEL: 'info' });
    const log = pino(options, { write: (line: string) => void lines.push(line) });
    log.info(
      {
        req: { headers: { authorization: 'Bearer eyJhbGciOi', 'x-pulseops-signature': 't=1,v1=abc' } },
        device: { pushToken: 'ExponentPushToken[abc]' },
        monitor: { webhookSecret: 's3cr3t' },
      },
      'hello',
    );
    const record = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({ level: 'info', service: 'pulseops-api', msg: 'hello' });
    expect(typeof record.time).toBe('string');
    const raw = lines[0] ?? '';
    expect(raw).not.toContain('eyJhbGciOi');
    expect(raw).not.toContain('ExponentPushToken[abc]');
    expect(raw).not.toContain('s3cr3t');
    expect(raw).not.toContain('v1=abc');
    expect(REDACT_PATHS.length).toBeGreaterThan(5);
  });

  it('pretty-prints only in development', () => {
    expect(loggerOptions({ NODE_ENV: 'development', LOG_LEVEL: 'debug' }).transport).toBeDefined();
    expect(loggerOptions({ NODE_ENV: 'production', LOG_LEVEL: 'info' }).transport).toBeUndefined();
  });
});
