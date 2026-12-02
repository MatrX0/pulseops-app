import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCertificateInspector, toCertificateInfo } from './sslInspector';
import type { Resolver } from './ssrf';

const fixture = (name: string) => readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url));
const cert = fixture('tls-cert.pem');
const key = fixture('tls-key.pem');
const validTo = new Date(new X509Certificate(cert).validTo);
const DAY = 24 * 60 * 60 * 1000;

let server: Server;
let port: number;
let handshakes = 0;

beforeAll(async () => {
  server = createServer({ cert, key }, (socket) => {
    handshakes += 1;
    socket.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** `tls.test` resolves to the loopback test server. */
const loopback: Resolver = async () => [{ address: '127.0.0.1', family: 4 }];
/** Only the loopback server is reachable; tests opt out of the SSRF policy explicitly. */
const allowAll = () => false;

describe('certificate inspector', () => {
  it('reads subject, issuer, expiry and days remaining from a live handshake', async () => {
    const inspect = createCertificateInspector({
      resolver: loopback,
      isBlocked: allowAll,
      now: () => validTo.getTime() - 10.5 * DAY,
    });
    const result = await inspect(`https://tls.test:${port}/health`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.certificate).toMatchObject({
      subject: 'tls.test',
      issuer: 'PulseOps Test CA tls.test',
      daysRemaining: 10,
      // Self-signed: readable, but not trusted.
      authorized: false,
    });
    expect(result.certificate.validTo.getTime()).toBe(validTo.getTime());
    expect(result.certificate.authorizationError).toMatch(/SELF_SIGNED|self.signed/i);
  });

  it('refuses loopback targets under the real SSRF policy, before any handshake', async () => {
    const before = handshakes;
    const result = await createCertificateInspector({ resolver: loopback })(`https://tls.test:${port}/`);
    expect(result).toMatchObject({ ok: false, reason: 'BLOCKED' });
    expect(handshakes).toBe(before);
  });

  it('re-checks the dialled address at connect time (DNS rebinding)', async () => {
    let calls = 0;
    // First answer (validation) is public, the second (socket lookup) is loopback.
    const rebinding: Resolver = async () =>
      calls++ === 0 ? [{ address: '93.184.215.14', family: 4 }] : [{ address: '127.0.0.1', family: 4 }];
    const result = await createCertificateInspector({ resolver: rebinding })(`https://rebind.test:${port}/`);
    expect(result).toMatchObject({ ok: false, reason: 'BLOCKED' });
  });

  it('skips plain http and blocked hostnames', async () => {
    const inspect = createCertificateInspector({ resolver: loopback });
    expect(await inspect('http://example.com')).toMatchObject({ ok: false, reason: 'NOT_HTTPS' });
    expect(await inspect('https://localhost/')).toMatchObject({ ok: false, reason: 'BLOCKED' });
    expect(await inspect('https://169.254.169.254/latest/meta-data')).toMatchObject({ ok: false, reason: 'BLOCKED' });
  });

  it('times out on a server that never finishes the handshake', async () => {
    const { createServer: createTcp } = await import('node:net');
    const silent = createTcp(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const silentPort = (silent.address() as AddressInfo).port;
    try {
      const inspect = createCertificateInspector({ resolver: loopback, isBlocked: allowAll, timeoutMs: 300 });
      expect(await inspect(`https://tls.test:${silentPort}/`)).toMatchObject({ ok: false, reason: 'TIMEOUT' });
    } finally {
      silent.close();
    }
  });
});

describe('toCertificateInfo', () => {
  it('handles multi-valued names and unreadable dates', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const base = {
      subject: { CN: ['api.example.com', 'www.example.com'] } as never,
      issuer: { O: "Let's Encrypt", CN: 'R11' } as never,
      valid_from: 'Nov  1 00:00:00 2026 GMT',
      valid_to: 'Dec  6 00:00:00 2026 GMT',
      fingerprint256: 'AA:BB',
    };
    const info = toCertificateInfo(base, { authorized: true }, now);
    expect(info).toMatchObject({ subject: 'api.example.com', issuer: "Let's Encrypt R11", daysRemaining: 5, authorized: true });
    expect(toCertificateInfo({ ...base, valid_to: 'garbage' }, { authorized: true }, now)).toBeNull();
  });
});
