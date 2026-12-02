import { describe, expect, it } from 'vitest';
import {
  displayUrl,
  formatDuration,
  formatInterval,
  formatLatency,
  formatRelative,
  formatStatusCode,
  formatUptime,
} from './format';

describe('format', () => {
  it('latency', () => {
    expect(formatLatency(142.4)).toBe('142ms');
    expect(formatLatency(1240)).toBe('1.24s');
    expect(formatLatency(12_400)).toBe('12.4s');
    expect(formatLatency(null)).toBe('—');
  });

  it('uptime never rounds up to 100%', () => {
    expect(formatUptime(99.999)).toBe('99.99%');
    expect(formatUptime(100)).toBe('100%');
    expect(formatUptime(87.456)).toBe('87.45%');
  });

  it('durations and relative time', () => {
    expect(formatDuration(42_000)).toBe('42s');
    expect(formatDuration(6 * 60_000)).toBe('6m');
    expect(formatDuration(74 * 60_000)).toBe('1h 14m');
    expect(formatDuration(51 * 3_600_000)).toBe('2d 3h');
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(formatRelative('2026-12-01T11:59:58Z', now)).toBe('just now');
    expect(formatRelative('2026-12-01T11:56:00Z', now)).toBe('4m ago');
  });

  it('status codes', () => {
    expect(formatStatusCode(200)).toBe('200 OK');
    expect(formatStatusCode(503)).toBe('503 Unavailable');
    expect(formatStatusCode(418)).toBe('418');
    expect(formatStatusCode(null, 'ETIMEDOUT')).toBe('TIMEOUT');
    expect(formatStatusCode(null, 'ECONNREFUSED')).toBe('REFUSED');
  });

  it('urls and intervals', () => {
    expect(displayUrl('https://api.example.com/health/')).toBe('api.example.com/health');
    expect(formatInterval(30)).toBe('30s');
    expect(formatInterval(300)).toBe('5m');
  });
});
