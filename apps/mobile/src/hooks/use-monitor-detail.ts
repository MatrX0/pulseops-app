import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type CheckResult,
  type Incident,
  type MetricsRange,
  type MonitorMetrics,
  type MonitorSummary,
} from '@pulseops/shared';
import { useDataSource } from '@/services/data-provider';
import { usePulseStore } from './use-pulse-store';

const EMPTY: readonly CheckResult[] = [];
const RECENT_LIMIT = 20;

export interface UseMonitorDetailResult {
  isLoading: boolean;
  monitor: MonitorSummary | undefined;
  metrics: MonitorMetrics | null;
  recentChecks: CheckResult[];
  openIncident: Incident | undefined;
  isOutageSimulated: boolean;
  now: number;
  isChecking: boolean;
  runCheckNow: () => Promise<CheckResult | null>;
  isUpdatingPause: boolean;
  setPaused: (paused: boolean) => Promise<void>;
  /** Initial data load failed (e.g. API unreachable when opened from a notification). */
  loadError: string | null;
  retryLoad: () => Promise<void>;
  /** The metrics request failed; the chart shows a retry instead of a skeleton. */
  metricsError: string | null;
  retryMetrics: () => void;
}

export function useMonitorDetail(monitorId: string, range: MetricsRange): UseMonitorDetailResult {
  const source = useDataSource();
  const ready = usePulseStore((s) => s.ready);
  const now = usePulseStore((s) => s.now);
  const monitor = usePulseStore((s) => s.monitors.find((m) => m.id === monitorId));
  const checks = usePulseStore((s) => s.checks[monitorId] ?? EMPTY);
  const openIncident = usePulseStore((s) =>
    s.incidents.find((i) => i.monitorId === monitorId && i.status !== 'RESOLVED'),
  );
  const isOutageSimulated = usePulseStore((s) => s.outageMonitorId === monitorId);
  const [isChecking, setIsChecking] = useState(false);
  const [isUpdatingPause, setIsUpdatingPause] = useState(false);

  const loadError = usePulseStore((s) => s.error);
  const [metrics, setMetrics] = useState<MonitorMetrics | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [metricsAttempt, setMetricsAttempt] = useState(0);
  const hasMonitor = monitor !== undefined;
  const lastCheckedAt = monitor?.lastCheckedAt ?? null;

  // Live sources fetch history on demand; the demo already has it in memory.
  useEffect(() => {
    if (hasMonitor) source.loadChecks(monitorId).catch(() => undefined);
  }, [source, monitorId, hasMonitor]);

  // Refresh metrics when the range flips or a new check lands for this monitor.
  useEffect(() => {
    if (!hasMonitor) return;
    let cancelled = false;
    source
      .loadMetrics(monitorId, range)
      .then((m) => {
        if (cancelled) return;
        setMetrics(m);
        setMetricsError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setMetricsError(err instanceof Error ? err.message : 'Could not load metrics');
      });
    return () => {
      cancelled = true;
    };
  }, [source, monitorId, range, lastCheckedAt, hasMonitor, metricsAttempt]);

  const retryMetrics = useCallback(() => {
    setMetricsError(null);
    setMetricsAttempt((n) => n + 1);
  }, []);
  const retryLoad = useCallback(() => source.refresh(), [source]);

  const recentChecks = useMemo(() => checks.slice(-RECENT_LIMIT).reverse(), [checks]);

  const runCheckNow = useCallback(async () => {
    setIsChecking(true);
    try {
      return await source.runCheckNow(monitorId);
    } finally {
      setIsChecking(false);
    }
  }, [source, monitorId]);

  const setPaused = useCallback(
    async (paused: boolean) => {
      setIsUpdatingPause(true);
      try {
        await source.setPaused(monitorId, paused);
      } finally {
        setIsUpdatingPause(false);
      }
    },
    [source, monitorId],
  );

  return {
    isLoading: !ready,
    monitor,
    metrics,
    recentChecks,
    openIncident,
    isOutageSimulated,
    now,
    isChecking,
    runCheckNow,
    isUpdatingPause,
    setPaused,
    loadError,
    retryLoad,
    metricsError,
    retryMetrics,
  };
}
