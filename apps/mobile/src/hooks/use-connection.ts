import { useCallback, useState } from 'react';
import { useDataSource } from '@/services/data-provider';
import type { ConnectionState } from '@/services/data-source';
import { usePulseStore } from './use-pulse-store';

export interface UseConnectionResult {
  connection: ConnectionState;
  error: string | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
}

/** Live-stream health plus pull-to-refresh, for banners and settings. */
export function useConnection(): UseConnectionResult {
  const source = useDataSource();
  const connection = usePulseStore((s) => s.connection);
  const error = usePulseStore((s) => s.error);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await source.refresh();
    } finally {
      setRefreshing(false);
    }
  }, [source]);

  return { connection, error, refreshing, refresh };
}
