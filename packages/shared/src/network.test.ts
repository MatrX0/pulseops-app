import { describe, expect, it } from 'vitest';
import { isBlockedHostLiteral, isBlockedIp, isIpLiteral } from './network';

describe('SSRF address rules', () => {
  it.each([
    '127.0.0.1',
    '127.8.9.10',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.20',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '0:0:0:0:0:0:0:1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1', // IPv4-mapped loopback, hex form
    '::ffff:a9fe:a9fe', // IPv4-mapped 169.254.169.254
    '64:ff9b::a00:5', // NAT64 → 10.0.0.5
    '2002:7f00:1::', // 6to4 → 127.0.0.1
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.0.1', '93.184.216.34', '2606:4700::1111', '::ffff:808:808'])(
    'allows public %s',
    (ip) => {
      expect(isBlockedIp(ip)).toBe(false);
    },
  );

  it('recognises IP literals', () => {
    expect(isIpLiteral('10.0.0.1')).toBe(true);
    expect(isIpLiteral('[::1]')).toBe(true);
    expect(isIpLiteral('api.example.com')).toBe(false);
    expect(isIpLiteral('1.2.3')).toBe(false);
  });

  it('blocks internal hostnames', () => {
    expect(isBlockedHostLiteral('localhost')).toBe(true);
    expect(isBlockedHostLiteral('LOCALHOST.')).toBe(true);
    expect(isBlockedHostLiteral('api.localhost')).toBe(true);
    expect(isBlockedHostLiteral('metadata.google.internal')).toBe(true);
    expect(isBlockedHostLiteral('printer.local')).toBe(true);
    expect(isBlockedHostLiteral('[::1]')).toBe(true);
    expect(isBlockedHostLiteral('api.example.com')).toBe(false);
    expect(isBlockedHostLiteral('8.8.8.8')).toBe(false);
  });
});
