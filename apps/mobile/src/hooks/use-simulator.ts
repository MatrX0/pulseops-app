import { useCallback, useMemo } from 'react';
import type { MonitorStatus } from '@pulseops/shared';
import { useDataSource } from '@/services/data-provider';
import type { AlertNotice } from '@/services/data-source';
import { usePulseStore } from './use-pulse-store';

export interface OutageCandidate {
  id: string;
  name: string;
  status: MonitorStatus;
  failureThreshold: number;
}

export interface UseOutageSimulatorResult {
  isAvailable: boolean;
  targetId: string | null;
  candidates: OutageCandidate[];
  setTarget: (monitorId: string | null) => void;
}

/** Demo-only control that forces one monitor to fail on every check. */
export function useOutageSimulator(): UseOutageSimulatorResult {
  const source = useDataSource();
  const targetId = usePulseStore((s) => s.outageMonitorId);
  const monitors = usePulseStore((s) => s.monitors);

  const candidates = useMemo(
    () =>
      monitors.map((m) => ({
        id: m.id,
        name: m.name,
        status: m.currentStatus,
        failureThreshold: m.failureThreshold,
      })),
    [monitors],
  );

  const setTarget = useCallback(
    (monitorId: string | null) => source.setSimulatedOutage(monitorId),
    [source],
  );

  return { isAvailable: source.kind === 'demo', targetId, candidates, setTarget };
}

export function useAlertNotice(): { alert: AlertNotice | null; dismiss: () => void } {
  const source = useDataSource();
  const alert = usePulseStore((s) => s.alert);
  const dismiss = useCallback(() => source.dismissAlert(), [source]);
  return { alert, dismiss };
}

export function useDataMode(): 'demo' | 'live' {
  return useDataSource().kind;
}
