import { useLocalSearchParams } from 'expo-router';
import { IncidentDetailScreen } from '@/screens/incident-detail';

/** Deep-link target for alert notifications: `pulseops://incident/<id>`. */
export default function IncidentRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <IncidentDetailScreen incidentId={id} />;
}

/** A crash in this route shows a themed retry screen instead of taking down the app. */
export { RouteErrorFallback as ErrorBoundary } from '@/components/error-fallback';
