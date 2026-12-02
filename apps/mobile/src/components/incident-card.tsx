import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Incident } from '@pulseops/shared';
import { severityTone, spacing, useTheme } from '@/theme';
import { formatDateTime, formatDuration } from '@/utils/format';
import { Button, Card, IncidentStatusBadge, SeverityBadge, Text } from './ui';

export interface IncidentCardProps {
  incident: Incident;
  now: number;
  onPress: (incidentId: string) => void;
  onAcknowledge?: (incidentId: string) => void;
  acknowledging?: boolean;
  /** Draw the timeline spine below the node (false for the last item of a section). */
  connector?: boolean;
}

/** Timeline entry: a node on the spine plus the incident card. */
export const IncidentCard = memo(function IncidentCard({
  incident,
  now,
  onPress,
  onAcknowledge,
  acknowledging = false,
  connector = true,
}: IncidentCardProps) {
  const theme = useTheme();
  const tone = incident.status === 'RESOLVED' ? 'up' : severityTone(incident.severity);
  const end = incident.resolvedAt === null ? now : Date.parse(incident.resolvedAt);
  const duration = formatDuration(end - Date.parse(incident.startedAt));
  const isSsl = incident.kind === 'SSL_EXPIRY';

  return (
    <View style={styles.row}>
      <View style={styles.spine}>
        <View style={[styles.node, { borderColor: theme.tone(tone), backgroundColor: theme.colors.bg }]}>
          {incident.status === 'RESOLVED' ? null : (
            <View style={[styles.nodeCore, { backgroundColor: theme.tone(tone) }]} />
          )}
        </View>
        {connector ? <View style={[styles.line, { backgroundColor: theme.colors.hairline }]} /> : null}
      </View>

      <Card padded={false} style={styles.card}>
        <Pressable
          onPress={() => onPress(incident.id)}
          accessibilityRole="button"
          accessibilityLabel={`${incident.severity.toLowerCase()} incident on ${incident.monitorName}, ${incident.cause}, ${incident.status.toLowerCase()}, ${duration}`}
          accessibilityHint="Opens the incident timeline"
          style={({ pressed }) => [styles.content, pressed && { backgroundColor: theme.colors.surfaceRaised }]}
        >
        <View style={styles.badges}>
          <SeverityBadge severity={incident.severity} size="sm" />
          <IncidentStatusBadge status={incident.status} size="sm" />
          <View style={styles.flex} />
          <Text mono variant="caption" tone="muted">
            {duration}
          </Text>
        </View>

        <Text variant="body" weight="semibold" numberOfLines={1}>
          {incident.monitorName}
        </Text>
        <Text mono variant="title" weight="medium" tone={incident.status === 'RESOLVED' ? 'default' : tone}>
          {incident.cause}
        </Text>

        <View style={styles.facts}>
          {isSsl ? null : (
            <Text variant="caption" tone="muted">
              <Text mono variant="caption" tone="default">
                {incident.confirmedFailures}/{incident.failureThreshold}
              </Text>{' '}
              failed checks
            </Text>
          )}
          <Text variant="caption" tone="muted">
            started <Text mono variant="caption" tone="default">{formatDateTime(incident.startedAt)}</Text>
          </Text>
        </View>
        </Pressable>

        {incident.status === 'OPEN' && onAcknowledge !== undefined ? (
          <View style={styles.action}>
            <Button
              label="Acknowledge"
              icon="check"
              size="sm"
              variant="secondary"
              loading={acknowledging}
              onPress={() => onAcknowledge(incident.id)}
              accessibilityHint="Marks this incident as being looked at"
            />
          </View>
        ) : null}
      </Card>
    </View>
  );
});

const NODE = 14;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.md },
  spine: { width: NODE, alignItems: 'center', paddingTop: spacing.lg + 2 },
  node: {
    width: NODE,
    height: NODE,
    borderRadius: NODE / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeCore: { width: 6, height: 6, borderRadius: 3 },
  line: { flex: 1, width: 1, marginTop: spacing.xs, marginBottom: -spacing.sm - spacing.lg },
  card: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.xs + 2 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2 },
  flex: { flex: 1 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, marginTop: spacing.xxs },
  action: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, marginTop: -spacing.xs },
});
