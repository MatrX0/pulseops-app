import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import type { PulseDataSource } from './data-source';
import { DemoDataSource } from './demo/demo-source';
import { LiveDataSource } from './live/live-source';
import { useSession, type SessionMode } from './session';

const DataSourceContext = createContext<PulseDataSource | null>(null);

/**
 * Owns the active data source for a signed-in session and drives its
 * lifecycle. Keyed by mode in the root layout, so switching sessions tears the
 * old source (timers, SSE connection) down.
 */
export function DataProvider({ mode, children }: { mode: SessionMode; children: ReactNode }) {
  const { client, getToken, expire } = useSession();
  const [source] = useState<PulseDataSource>(() => {
    if (mode === 'live' && client !== null) {
      return new LiveDataSource({ client, getToken, onUnauthorized: expire });
    }
    return new DemoDataSource();
  });

  useEffect(() => {
    source.start();
    return () => source.stop();
  }, [source]);

  return <DataSourceContext value={source}>{children}</DataSourceContext>;
}

export function useDataSource(): PulseDataSource {
  const source = use(DataSourceContext);
  if (source === null) throw new Error('Data hooks must be used inside <DataProvider>');
  return source;
}
