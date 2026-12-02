import { describe, expect, it } from 'vitest';
import { createSseParser } from './sse-parser';

const ready = { type: 'ready', at: '2026-12-02T10:00:00.000Z' };
const status = {
  type: 'monitor.status',
  monitorId: '3b1f6c2e-9d4a-4e7b-8c1d-2a5f0e9b7c01',
  status: 'DOWN',
  previousStatus: 'DEGRADED',
  at: '2026-12-02T10:00:30.000Z',
};

describe('createSseParser', () => {
  it('parses whole frames and skips comments', () => {
    const parser = createSseParser();
    const out = parser.push(`event: ready\ndata: ${JSON.stringify(ready)}\n\n: keep-alive\n\n`);
    expect(out).toEqual([ready]);
  });

  it('reassembles frames split across chunks, including CRLF streams', () => {
    const parser = createSseParser();
    const text = `event: monitor.status\r\ndata: ${JSON.stringify(status)}\r\n\r\n`;
    const cut = Math.floor(text.length / 2);
    expect(parser.push(text.slice(0, cut))).toEqual([]);
    expect(parser.push(text.slice(cut))).toEqual([status]);
  });

  it('drops malformed or unknown events without breaking the stream', () => {
    const parser = createSseParser();
    const out = parser.push(
      `data: {not json\n\ndata: ${JSON.stringify({ type: 'mystery' })}\n\ndata: ${JSON.stringify(ready)}\n\n`,
    );
    expect(out).toEqual([ready]);
  });
});
