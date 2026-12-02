import { fetch as streamingFetch } from 'expo/fetch';
import type { StreamEvent } from '@pulseops/shared';
import { createSseParser } from './sse-parser';

export type StreamState = 'connecting' | 'live' | 'reconnecting';

export interface EventStreamOptions {
  url: string;
  getToken: () => string | null;
  onEvent: (event: StreamEvent) => void;
  onState: (state: StreamState) => void;
  onUnauthorized: () => void;
}

/**
 * Subscribes to `GET /api/v1/stream`. Uses `expo/fetch` because React
 * Native's built-in fetch can't stream a response body; the bearer token goes
 * in a header (EventSource can't send one). Reconnects with capped backoff.
 */
export function openEventStream(options: EventStreamOptions): () => void {
  let closed = false;
  let attempt = 0;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleRetry = () => {
    if (closed) return;
    options.onState('reconnecting');
    const delay = Math.min(30_000, 1_000 * 2 ** attempt) + Math.random() * 500;
    attempt += 1;
    retryTimer = setTimeout(() => void connect(), delay);
  };

  async function connect(): Promise<void> {
    if (closed) return;
    const token = options.getToken();
    if (token === null) return;
    controller = new AbortController();
    if (attempt === 0) options.onState('connecting');

    try {
      const response = await streamingFetch(options.url, {
        headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (response.status === 401) {
        options.onUnauthorized();
        return;
      }
      if (!response.ok || response.body === null) throw new Error(`stream status ${response.status}`);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          if (event.type === 'ready') {
            attempt = 0;
            options.onState('live');
          }
          options.onEvent(event);
        }
      }
      scheduleRetry(); // server closed the stream (deploy, proxy timeout)
    } catch {
      if (!closed) scheduleRetry();
    }
  }

  void connect();

  return () => {
    closed = true;
    if (retryTimer !== null) clearTimeout(retryTimer);
    controller?.abort();
  };
}
