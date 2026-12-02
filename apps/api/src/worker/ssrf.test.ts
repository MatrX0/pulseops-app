import type { LookupAddress } from 'node:dns';
import { describe, expect, it } from 'vitest';
import { createGuardedLookup, inspectTarget, SsrfBlockedError, type ResolvedAddress, type Resolver } from './ssrf';

/** Deterministic DNS so tests never touch the network. */
function fakeResolver(table: Record<string, string[]>): Resolver {
  return async (hostname) => {
    const ips = table[hostname];
    if (ips === undefined) {
      const err: NodeJS.ErrnoException = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      err.code = 'ENOTFOUND';
      throw err;
    }
    return ips.map((address): ResolvedAddress => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
}

const resolver = fakeResolver({
  'example.com': ['93.184.215.14', '2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
  'api.github.com': ['140.82.121.6'],
  localhost: ['127.0.0.1', '::1'],
  'internal.corp.example': ['10.0.0.5'],
  'rebind.example': ['93.184.215.14', '192.168.1.10'],
  'loopback.example': ['127.0.0.1'],
  'metadata.example': ['169.254.169.254'],
});

describe('inspectTarget — required SSRF cases', () => {
  it.each([
    ['http://127.0.0.1', 'BLOCKED_ADDRESS'],
    ['http://localhost', 'BLOCKED_HOST'],
    ['http://169.254.169.254/latest/meta-data/', 'BLOCKED_ADDRESS'],
    ['http://10.0.0.5', 'BLOCKED_ADDRESS'],
    ['file:///etc/passwd', 'PROTOCOL'],
  ] as const)('blocks %s', async (url, reason) => {
    const verdict = await inspectTarget(url, { resolver });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toBe(reason);
  });

  it.each(['https://example.com/health', 'https://api.github.com/zen', 'http://example.com:8080/status?x=1'])(
    'allows public %s',
    async (url) => {
      const verdict = await inspectTarget(url, { resolver });
      expect(verdict.ok).toBe(true);
      if (verdict.ok) expect(verdict.addresses.length).toBeGreaterThan(0);
    },
  );
});

describe('inspectTarget — bypass attempts', () => {
  it.each([
    'http://2130706433/', // decimal 127.0.0.1
    'http://0x7f000001/', // hex 127.0.0.1
    'http://0177.0.0.1/', // octal 127.0.0.1
    'http://127.1/', // short form
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/', // IPv4-mapped metadata
    'http://0.0.0.0/',
    'http://172.16.4.2/',
    'http://192.168.0.1/',
    'http://[fd00::1]/',
  ])('blocks encoded internal address %s', async (url) => {
    const verdict = await inspectTarget(url, { resolver });
    expect(verdict.ok).toBe(false);
  });

  it.each(['gopher://example.com', 'ftp://example.com/file', 'javascript:alert(1)', 'data:text/plain,hi', 'ws://example.com'])(
    'blocks non-HTTP protocol %s',
    async (url) => {
      const verdict = await inspectTarget(url, { resolver });
      expect(verdict).toMatchObject({ ok: false, reason: 'PROTOCOL' });
    },
  );

  it('blocks hostnames that resolve to internal addresses', async () => {
    for (const host of ['internal.corp.example', 'loopback.example', 'metadata.example']) {
      const verdict = await inspectTarget(`https://${host}/`, { resolver });
      expect(verdict).toMatchObject({ ok: false, reason: 'BLOCKED_ADDRESS' });
    }
  });

  it('blocks when any one of several DNS answers is internal', async () => {
    const verdict = await inspectTarget('https://rebind.example/', { resolver });
    expect(verdict).toMatchObject({ ok: false, reason: 'BLOCKED_ADDRESS' });
  });

  it('blocks internal-only hostnames before DNS', async () => {
    for (const host of ['app.localhost', 'metadata.google.internal', 'printer.local']) {
      const verdict = await inspectTarget(`http://${host}/`, { resolver });
      expect(verdict).toMatchObject({ ok: false, reason: 'BLOCKED_HOST' });
    }
  });

  it('rejects embedded credentials and malformed URLs', async () => {
    expect(await inspectTarget('https://user:pass@example.com/', { resolver })).toMatchObject({
      ok: false,
      reason: 'CREDENTIALS',
    });
    expect(await inspectTarget('not a url', { resolver })).toMatchObject({ ok: false, reason: 'INVALID_URL' });
  });

  it('reports unresolvable hosts as DNS failures, not SSRF', async () => {
    expect(await inspectTarget('https://does-not-exist.example/', { resolver })).toMatchObject({
      ok: false,
      reason: 'DNS',
      code: 'ENOTFOUND',
    });
  });
});

describe('createGuardedLookup — connect-time pinning', () => {
  const lookupOnce = (host: string, all: boolean) =>
    new Promise<{ err: NodeJS.ErrnoException | null; result: string | LookupAddress[] }>((resolve) => {
      createGuardedLookup({ resolver })(host, { all }, (err, result) => resolve({ err, result }));
    });

  it('hands out public addresses', async () => {
    const single = await lookupOnce('api.github.com', false);
    expect(single).toEqual({ err: null, result: '140.82.121.6' });
    const all = await lookupOnce('example.com', true);
    expect(all.err).toBeNull();
    expect(all.result).toHaveLength(2);
  });

  it('refuses internal answers with an SsrfBlockedError', async () => {
    for (const host of ['localhost', 'rebind.example', 'metadata.example']) {
      const { err } = await lookupOnce(host, true);
      expect(err).toBeInstanceOf(SsrfBlockedError);
      expect(err?.code).toBe('ESSRFBLOCKED');
    }
  });
});
