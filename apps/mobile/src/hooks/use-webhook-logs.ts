import { useMemo } from 'react';
import type { WebhookEvent } from '@pulseops/shared';
import { usePulseStore } from './use-pulse-store';

export type WebhookFilter = 'all' | 'ok' | 'warn' | 'fail' | 'rejected';

const searchIndex = new WeakMap<WebhookEvent, string>();

function haystack(event: WebhookEvent): string {
  let text = searchIndex.get(event);
  if (text === undefined) {
    text = [
      event.event,
      event.monitorName,
      event.source,
      String(event.responseStatus),
      JSON.stringify(event.payload),
    ]
      .join(' ')
      .toLowerCase();
    searchIndex.set(event, text);
  }
  return text;
}

const isRejected = (e: WebhookEvent) => !e.signatureValid || e.responseStatus >= 400;

function matches(e: WebhookEvent, filter: WebhookFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'rejected':
      return isRejected(e);
    case 'ok':
    case 'warn':
    case 'fail':
      return !isRejected(e) && e.status === filter;
  }
}

export interface UseWebhookLogsResult {
  isLoading: boolean;
  events: WebhookEvent[];
  counts: Record<WebhookFilter, number>;
  now: number;
}

export function useWebhookLogs(options: { query?: string; filter?: WebhookFilter } = {}): UseWebhookLogsResult {
  const { query = '', filter = 'all' } = options;
  const ready = usePulseStore((s) => s.ready);
  const all = usePulseStore((s) => s.webhooks);
  const now = usePulseStore((s) => s.now);

  const counts = useMemo<Record<WebhookFilter, number>>(
    () => ({
      all: all.length,
      ok: all.filter((e) => matches(e, 'ok')).length,
      warn: all.filter((e) => matches(e, 'warn')).length,
      fail: all.filter((e) => matches(e, 'fail')).length,
      rejected: all.filter(isRejected).length,
    }),
    [all],
  );

  const events = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((e) => matches(e, filter) && (q === '' || haystack(e).includes(q)));
  }, [all, filter, query]);

  return { isLoading: !ready, events, counts, now };
}
