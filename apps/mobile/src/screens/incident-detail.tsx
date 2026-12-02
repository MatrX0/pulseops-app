import { ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { IncidentEvent } from '@pulseops/shared';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  IncidentStatusBadge,
  ScreenHeader,
  SeverityBadge,
  SkeletonList,
  Text,
} from '@/components/ui';
import { useIncident } from '@/hooks/use-incidents';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { severityTone, spacing, useTheme, type Tone } from '@/theme';
import { formatClock, formatDateTime, formatDuration } from '@/utils/format';
import { haptic } from '@/utils/haptics';

const EVENT_LOOK: Record<IncidentEvent['type'], { label: string; tone: Tone }> = {
  CHECK_FAILED: { label: 'Check failed', tone: 'degraded' },
  OPENED: { label: 'Incident opened', tone: 'down' },
  NOTIFIED: { label: 'Notification', tone: 'accent' },
  ESCALATED: { label: 'Escalated', tone: 'down' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'degraded' },
  RESOLVED: { label: 'Resolved', tone: 'up' },
};

export function IncidentDetailScreen({ incidentId }: { incidentId: string }) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useScreenInsets();
  const { incident, monitor, now, isLoading, acknowledge, isAcknowledging, loadError, retry } = useIncident(incidentId);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/incidents'));

  if (isLoading) {
    return (
      <View style={[styles.root, styles.pad, { backgroundColor: theme.colors.bg, paddingTop: insets.paddingTop }]}>
        <SkeletonList count={2} />
      </View>
    );
  }

  if (incident === undefined) {
    return (
      <View style={[styles.root, styles.pad, { backgroundColor: theme.colors.bg, paddingTop: insets.paddingTop }]}>
        <ScreenHeader title="Incident" onBack={back} />
        {loadError !== null ? (
          <ErrorState title="Couldn't load this incident" body={loadError} onRetry={retry} />
        ) : (
          <EmptyState
            icon="help-circle"
            title="Incident not found"
            body="It may be older than the recent list, or the link is out of date."
            action={<Button label="Refresh" icon="refresh-cw" size="sm" variant="secondary" onPress={() => void retry()} />}
          />
        )}
      </View>
    );
  }

  const tone = incident.status === 'RESOLVED' ? 'up' : severityTone(incident.severity);
  const end = incident.resolvedAt === null ? now : Date.parse(incident.resolvedAt);
  const isSsl = incident.kind === 'SSL_EXPIRY';

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: theme.colors.bg }]}
      contentInsetAdjustmentBehavior={insets.contentInsetAdjustmentBehavior}
      contentContainerStyle={[styles.content, { paddingTop: insets.paddingTop, paddingBottom: insets.paddingBottom }]}
    >
      <ScreenHeader
        title={incident.monitorName}
        onBack={back}
        subtitle={
          <View style={styles.badges}>
            <SeverityBadge severity={incident.severity} />
            <IncidentStatusBadge status={incident.status} />
          </View>
        }
      />

      <Card rail={tone} style={styles.cause}>
        <Text variant="small" tone="muted">
          Root cause
        </Text>
        <Text mono variant="display" weight="medium" tone={tone}>
          {incident.cause}
        </Text>
        <Text variant="small" tone="muted">
          {incident.summary}
        </Text>
      </Card>

      <View style={styles.facts}>
        {isSsl ? null : (
          <View style={styles.fact}>
            <Text variant="caption" tone="muted">
              Confirmed by
            </Text>
            <Text mono variant="body" weight="medium">
              {incident.confirmedFailures}/{incident.failureThreshold} failed checks
            </Text>
          </View>
        )}
        <View style={styles.fact}>
          <Text variant="caption" tone="muted">
            {incident.resolvedAt === null ? 'Running for' : 'Lasted'}
          </Text>
          <Text mono variant="body" weight="medium">
            {formatDuration(end - Date.parse(incident.startedAt))}
          </Text>
        </View>
        <View style={styles.fact}>
          <Text variant="caption" tone="muted">
            Started
          </Text>
          <Text mono variant="body" weight="medium">
            {formatDateTime(incident.startedAt)}
          </Text>
        </View>
        <View style={styles.fact}>
          <Text variant="caption" tone="muted">
            Acknowledged
          </Text>
          <Text mono variant="body" weight="medium" tone={incident.acknowledgedAt === null ? 'faint' : 'default'}>
            {incident.acknowledgedAt === null ? 'not yet' : formatDateTime(incident.acknowledgedAt)}
          </Text>
        </View>
      </View>

      <View style={styles.actions}>
        {incident.status === 'OPEN' ? (
          <View style={styles.flex}>
            <Button
              label="Acknowledge"
              icon="check"
              fullWidth
              loading={isAcknowledging}
              onPress={() => {
                haptic.success();
                void acknowledge();
              }}
              accessibilityHint="Tells your team you are looking at this incident"
            />
          </View>
        ) : null}
        {monitor === undefined ? null : (
          <Button
            label="Open monitor"
            icon="activity"
            variant="secondary"
            fullWidth={incident.status !== 'OPEN'}
            onPress={() => router.push({ pathname: '/monitor/[id]', params: { id: monitor.id } })}
          />
        )}
      </View>

      <Text variant="title" weight="semibold" accessibilityRole="header">
        Timeline
      </Text>
      <View>
        {incident.timeline.map((event, i) => {
          const look = EVENT_LOOK[event.type];
          const last = i === incident.timeline.length - 1;
          return (
            <View key={`${event.type}-${event.at}-${i}`} style={styles.event} accessible>
              <View style={styles.rail}>
                <View style={[styles.node, { backgroundColor: theme.tone(look.tone) }]} />
                {last ? null : <View style={[styles.line, { backgroundColor: theme.colors.hairline }]} />}
              </View>
              <View style={[styles.eventBody, !last && styles.eventGap]}>
                <View style={styles.eventHead}>
                  <Text variant="body" weight="medium">
                    {look.label}
                  </Text>
                  <Text mono variant="small" tone="faint">
                    {formatClock(event.at)}
                  </Text>
                </View>
                <Text variant="small" tone="muted">
                  {event.detail}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  pad: { paddingHorizontal: spacing.lg, gap: spacing.lg },
  content: { paddingHorizontal: spacing.lg, gap: spacing.lg, width: '100%', maxWidth: 720, alignSelf: 'center' },
  badges: { flexDirection: 'row', gap: spacing.xs + 2, marginTop: spacing.xs },
  cause: { gap: spacing.xs, paddingLeft: spacing.lg + 3 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.lg },
  fact: { width: '50%', gap: 2 },
  actions: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  event: { flexDirection: 'row', gap: spacing.md },
  rail: { width: 10, alignItems: 'center', paddingTop: 6 },
  node: { width: 10, height: 10, borderRadius: 5 },
  line: { flex: 1, width: 1, marginTop: spacing.xs },
  eventBody: { flex: 1, gap: 2 },
  eventGap: { paddingBottom: spacing.lg },
  eventHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.md },
});
