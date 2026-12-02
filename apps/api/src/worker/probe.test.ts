import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isBlockedIp } from '@pulseops/shared';
import { classifyProbeError } from './classify-error';
import { createProber } from './probe';
import type { Resolver } from './ssrf';

/*
 * These tests run real HTTP against a server on 127.0.0.1. Production policy
 * blocks loopback, so the tests swap in a policy that permits exactly
 * 127.0.0.1 and nothing else internal. Hostnames map through a fake resolver.
 */
const testPolicy = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);

let server: Server;
let port = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    if (path === '/ok') return res.end('healthy');
    if (path === '/teapot') return res.writeHead(418).end();
    if (path === '/slow') return void setTimeout(() => res.end('late'), 1_500);
    if (path === '/hop') return res.writeHead(302, { location: '/ok' }).end();
    if (path === '/loop') return res.writeHead(302, { location: '/loop' }).end();
    if (path === '/to-metadata') {
      return res.writeHead(301, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
    }
    if (path === '/to-internal-name') {
      return res.writeHead(307, { location: `http://intranet.example:${port}/ok` }).end();
    }
    if (path === '/to-file') return res.writeHead(302, { location: 'file:///etc/passwd' }).end();
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const resolver: Resolver = async (host) => {
  if (host === 'app.example') return [{ address: '127.0.0.1', family: 4 }];
  if (host === 'intranet.example') return [{ address: '10.1.2.3', family: 4 }];
  const err: NodeJS.ErrnoException = new Error(`getaddrinfo ENOTFOUND ${host}`);
  err.code = 'ENOTFOUND';
  throw err;
};

const probe = createProber({ resolver, isBlocked: testPolicy });
const target = (path: string, overrides: Partial<{ timeoutMs: number; expectedStatus: number }> = {}) => ({
  url: `http://app.example:${port}${path}`,
  method: 'GET' as const,
  timeoutMs: overrides.timeoutMs ?? 3_000,
  expectedStatus: overrides.expectedStatus ?? 200,
});

describe('createProber', () => {
  it('records status and latency for a healthy endpoint', async () => {
    const result = await probe(target('/ok'));
    expect(result).toMatchObject({ statusCode: 200, isSuccess: true, errorCategory: null, errorMessage: null });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('flags an unexpected status', async () => {
    const result = await probe(target('/teapot'));
    expect(result).toMatchObject({ statusCode: 418, isSuccess: false, errorCategory: 'UNEXPECTED_STATUS' });
  });

  it('accepts a non-200 status when that is what the monitor expects', async () => {
    expect((await probe(target('/teapot', { expectedStatus: 418 }))).isSuccess).toBe(true);
  });

  it('times out slow responses', async () => {
    const result = await probe(target('/slow', { timeoutMs: 300 }));
    expect(result).toMatchObject({ isSuccess: false, errorCategory: 'TIMEOUT', statusCode: null });
    expect(result.latencyMs).toBeLessThan(1_400);
  });

  it('follows a same-site redirect', async () => {
    const result = await probe(target('/hop'));
    expect(result).toMatchObject({ statusCode: 200, isSuccess: true, redirects: 1 });
  });

  it('stops after 3 redirects', async () => {
    const result = await probe(target('/loop'));
    expect(result).toMatchObject({ isSuccess: false, errorCategory: 'TOO_MANY_REDIRECTS', redirects: 3 });
  });

  it('re-validates every redirect hop', async () => {
    for (const path of ['/to-metadata', '/to-internal-name', '/to-file']) {
      const result = await probe(target(path));
      expect(result.errorCategory, path).toBe('SSRF_BLOCKED');
      expect(result.isSuccess).toBe(false);
    }
  });

  it('pins the dialled IP: a DNS answer that changes after the check is still blocked', async () => {
    let calls = 0;
    // First answer (pre-flight check) is allowed; the connect-time lookup gets an internal IP.
    const rebinding: Resolver = async () => {
      calls += 1;
      return [{ address: calls === 1 ? '127.0.0.1' : '10.0.0.5', family: 4 }];
    };
    const result = await createProber({ resolver: rebinding, isBlocked: testPolicy })({
      ...target('/ok'),
      url: `http://rebind.example:${port}/ok`,
    });
    expect(result.errorCategory).toBe('SSRF_BLOCKED');
    expect(calls).toBe(2);
  });

  it('blocks internal targets with the production policy', async () => {
    const strict = createProber({ resolver });
    for (const url of [`http://127.0.0.1:${port}/ok`, `http://app.example:${port}/ok`, 'http://169.254.169.254/']) {
      const result = await strict({ ...target('/ok'), url });
      expect(result.errorCategory, url).toBe('SSRF_BLOCKED');
    }
  });

  it('reports DNS failures', async () => {
    const result = await probe({ ...target('/ok'), url: 'https://nope.example/' });
    expect(result.errorCategory).toBe('DNS_ERROR');
  });

  it('reports refused connections', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    const result = await probe({ ...target('/ok'), url: `http://app.example:${closedPort}/` });
    expect(result.errorCategory).toBe('CONNECTION_REFUSED');
  });
});

describe('classifyProbeError', () => {
  const err = (code: string, cause?: unknown) => Object.assign(new Error(code), { code, cause });

  it.each([
    [err('ENOTFOUND'), 'DNS_ERROR'],
    [err('EAI_AGAIN'), 'DNS_ERROR'],
    [err('ECONNREFUSED'), 'CONNECTION_REFUSED'],
    [err('UND_ERR_CONNECT_TIMEOUT'), 'TIMEOUT'],
    [err('UND_ERR_HEADERS_TIMEOUT'), 'TIMEOUT'],
    [Object.assign(new Error('aborted'), { name: 'TimeoutError' }), 'TIMEOUT'],
    [err('CERT_HAS_EXPIRED'), 'TLS_ERROR'],
    [err('ERR_TLS_CERT_ALTNAME_INVALID'), 'TLS_ERROR'],
    [err('DEPTH_ZERO_SELF_SIGNED_CERT'), 'TLS_ERROR'],
    [err('UND_ERR_SOCKET', err('ECONNREFUSED')), 'CONNECTION_REFUSED'],
    [err('ECONNRESET'), 'NETWORK_ERROR'],
  ] as const)('%s → %s', (error, category) => {
    expect(classifyProbeError(error).category).toBe(category);
  });
});
