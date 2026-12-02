import { useCallback, useMemo } from 'react';
import { sslHealth, type CreateMonitorInput, type MonitorStatus, type MonitorSummary } from '@pulseops/shared';
import { useDataSource } from '@/services/data-provider';
import type { CreateMonitorResult, PulseBeat } from '@/services/data-source';
import { usePulseStore } from './use-pulse-store';

export type MonitorFilter = 'all' | 'down' | 'degraded' | 'ssl';

export interface FleetKpis {
  total: number;
  active: number;
  needsAttention: number;
  /** Mean 24h uptime across monitors that are not paused. */
  uptimePct: number | null;
  /** Mean latency of recent successful checks across active monitors. */
  avgLatencyMs: number | null;
  activeIncidents: number;
}

export interface UseMonitorsResult {
  isLoading: boolean;
  monitors: MonitorSummary[];
  counts: Record<MonitorFilter, number>;
  kpis: FleetKpis;
  pulse: PulseBeat[];
  now: number;
  createMonitor: (input: CreateMonitorInput) => Promise<CreateMonitorResult>;
}

const STATUS_ORDER: Record<MonitorStatus, number> = {
  DOWN: 0,
  DEGRADED: 1,
  UP: 2,
  UNKNOWN: 3,
  PAUSED: 4,
};

function hasSslIssue(m: MonitorSummary, now: number): boolean {
  const health = sslHealth(m.sslExpiresAt, now);
  return health === 'warning' || health === 'critical' || health === 'expired';
}

function matches(m: MonitorSummary, filter: MonitorFilter, now: number): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'down':
      return m.currentStatus === 'DOWN';
    case 'degraded':
      return m.currentStatus === 'DEGRADED';
    case 'ssl':
      return hasSslIssue(m, now);
  }
}

export function useMonitors(options: { query?: string; filter?: MonitorFilter } = {}): UseMonitorsResult {
  const { query = '', filter = 'all' } = options;
  const source = useDataSource();
  const ready = usePulseStore((s) => s.ready);
  const all = usePulseStore((s) => s.monitors);
  const incidents = usePulseStore((s) => s.incidents);
  const pulse = usePulseStore((s) => s.pulse);
  const now = usePulseStore((s) => s.now);

  const counts = useMemo<Record<MonitorFilter, number>>(
    () => ({
      all: all.length,
      down: all.filter((m) => matches(m, 'down', now)).length,
      degraded: all.filter((m) => matches(m, 'degraded', now)).length,
      ssl: all.filter((m) => matches(m, 'ssl', now)).length,
    }),
    [all, now],
  );

  const kpis = useMemo<FleetKpis>(() => {
    const active = all.filter((m) => m.currentStatus !== 'PAUSED');
    const latencies = active.flatMap((m) =>
      m.sparkline.filter((p) => p.isSuccess).map((p) => p.latencyMs),
    );
    return {
      total: all.length,
      active: active.length,
      needsAttention: all.filter(
        (m) => m.currentStatus === 'DOWN' || m.currentStatus === 'DEGRADED' || hasSslIssue(m, now),
      ).length,
      uptimePct:
        active.length === 0 ? null : active.reduce((sum, m) => sum + m.uptime24h, 0) / active.length,
      avgLatencyMs:
        latencies.length === 0 ? null : latencies.reduce((a, b) => a + b, 0) / latencies.length,
      activeIncidents: incidents.filter((i) => i.status !== 'RESOLVED').length,
    };
  }, [all, incidents, now]);

  const monitors = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((m) => matches(m, filter, now))
      .filter((m) => q === '' || m.name.toLowerCase().includes(q) || m.url.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          STATUS_ORDER[a.currentStatus] - STATUS_ORDER[b.currentStatus] || a.name.localeCompare(b.name),
      );
  }, [all, filter, query, now]);

  const createMonitor = useCallback(
    (input: CreateMonitorInput) => source.createMonitor(input),
    [source],
  );

  return { isLoading: !ready, monitors, counts, kpis, pulse, now, createMonitor };
}
