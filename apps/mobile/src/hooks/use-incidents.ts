import { useCallback, useMemo, useState } from 'react';
import type { Incident, MonitorSummary, Severity } from '@pulseops/shared';
import { useDataSource } from '@/services/data-provider';
import { usePulseStore } from './use-pulse-store';

export type SeverityFilter = 'all' | Severity;

function useAcknowledge() {
  const source = useDataSource();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const acknowledge = useCallback(
    async (incidentId: string) => {
      setPendingId(incidentId);
      try {
        await source.acknowledgeIncident(incidentId);
      } finally {
        setPendingId(null);
      }
    },
    [source],
  );
  return { acknowledge, acknowledgingId: pendingId };
}

export interface UseIncidentsResult {
  isLoading: boolean;
  active: Incident[];
  resolved: Incident[];
  counts: Record<SeverityFilter, number>;
  now: number;
  acknowledge: (incidentId: string) => Promise<void>;
  acknowledgingId: string | null;
}

export function useIncidents(options: { severity?: SeverityFilter } = {}): UseIncidentsResult {
  const { severity = 'all' } = options;
  const ready = usePulseStore((s) => s.ready);
  const incidents = usePulseStore((s) => s.incidents);
  const now = usePulseStore((s) => s.now);
  const { acknowledge, acknowledgingId } = useAcknowledge();

  const result = useMemo(() => {
    const open = incidents.filter((i) => i.status !== 'RESOLVED');
    const filtered = severity === 'all' ? incidents : incidents.filter((i) => i.severity === severity);
    return {
      active: filtered.filter((i) => i.status !== 'RESOLVED'),
      resolved: filtered.filter((i) => i.status === 'RESOLVED'),
      counts: {
        all: open.length,
        CRITICAL: open.filter((i) => i.severity === 'CRITICAL').length,
        WARNING: open.filter((i) => i.severity === 'WARNING').length,
      },
    };
  }, [incidents, severity]);

  return { isLoading: !ready, ...result, now, acknowledge, acknowledgingId };
}

/** Count used by the tab badge; re-renders only when the number changes. */
export function useOpenIncidentCount(): number {
  return usePulseStore((s) => s.incidents.filter((i) => i.status === 'OPEN').length);
}

export interface UseIncidentResult {
  isLoading: boolean;
  incident: Incident | undefined;
  monitor: MonitorSummary | undefined;
  now: number;
  acknowledge: () => Promise<void>;
  isAcknowledging: boolean;
  /** Last load error (API unreachable); lets a deep-linked screen offer a retry. */
  loadError: string | null;
  retry: () => Promise<void>;
}

export function useIncident(incidentId: string): UseIncidentResult {
  const ready = usePulseStore((s) => s.ready);
  const incident = usePulseStore((s) => s.incidents.find((i) => i.id === incidentId));
  const monitor = usePulseStore((s) => s.monitors.find((m) => m.id === incident?.monitorId));
  const now = usePulseStore((s) => s.now);
  const loadError = usePulseStore((s) => s.error);
  const source = useDataSource();
  const retry = useCallback(() => source.refresh(), [source]);
  const { acknowledge, acknowledgingId } = useAcknowledge();
  return {
    loadError,
    retry,
    isLoading: !ready,
    incident,
    monitor,
    now,
    acknowledge: () => acknowledge(incidentId),
    isAcknowledging: acknowledgingId === incidentId,
  };
}
