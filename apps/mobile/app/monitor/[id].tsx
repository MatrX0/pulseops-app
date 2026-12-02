import { useLocalSearchParams } from 'expo-router';
import { MonitorDetailScreen } from '@/screens/monitor-detail';

export default function MonitorRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MonitorDetailScreen monitorId={id} />;
}

/** A crash in this route shows a themed retry screen instead of taking down the app. */
export { RouteErrorFallback as ErrorBoundary } from '@/components/error-fallback';
