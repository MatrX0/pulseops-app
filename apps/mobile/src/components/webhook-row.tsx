import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { WebhookEvent } from '@pulseops/shared';
import { hairlineWidth, radii, spacing, useTheme, type Tone } from '@/theme';
import { formatClock, formatRelative, formatStatusCode } from '@/utils/format';
import { CodeBlock, Icon, StatusBadge, Text } from './ui';

const SOURCE_LABEL: Record<WebhookEvent['source'], string> = {
  github_actions: 'GitHub Actions',
  stripe: 'Stripe',
  ci_cd: 'CI/CD',
  cron_heartbeat: 'Cron heartbeat',
  custom: 'Custom',
};

function eventTone(e: WebhookEvent): Tone {
  if (!e.signatureValid || e.responseStatus >= 400) return 'down';
  if (e.status === 'fail') return 'down';
  if (e.status === 'warn') return 'degraded';
  return 'up';
}

export interface WebhookRowProps {
  event: WebhookEvent;
  now: number;
  expanded: boolean;
  onToggle: (eventId: string) => void;
}

export const WebhookRow = memo(function WebhookRow({ event, now, expanded, onToggle }: WebhookRowProps) {
  const theme = useTheme();
  const tone = eventTone(event);
  const rejected = !event.signatureValid || event.responseStatus >= 400;

  return (
    <View style={[styles.frame, { backgroundColor: theme.colors.surface, borderColor: theme.colors.hairline }]}>
      <Pressable
        onPress={() => onToggle(event.id)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${event.event} from ${SOURCE_LABEL[event.source]}, ${event.monitorName}, response ${event.responseStatus}`}
        accessibilityHint={expanded ? 'Hides the payload' : 'Shows the JSON payload'}
        style={({ pressed }) => [styles.head, pressed && { backgroundColor: theme.colors.surfaceRaised }]}
      >
        <View style={[styles.dot, { backgroundColor: theme.tone(tone) }]} />
        <View style={styles.main}>
          <Text mono variant="small" weight="medium" numberOfLines={1}>
            {event.event}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {event.monitorName} via {SOURCE_LABEL[event.source]}
          </Text>
        </View>
        <View style={styles.right}>
          <Text mono variant="caption" tone={rejected ? 'down' : 'muted'}>
            {event.responseStatus}
          </Text>
          <Text variant="caption" tone="faint">
            {formatRelative(event.receivedAt, now)}
          </Text>
        </View>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} tone="faint" />
      </Pressable>

      {expanded ? (
        <View style={[styles.body, { borderTopColor: theme.colors.hairline }]}>
          <View style={styles.badges}>
            <StatusBadge
              size="sm"
              tone={event.signatureValid ? 'up' : 'down'}
              label={event.signatureValid ? 'HMAC VALID' : 'HMAC INVALID'}
              accessibilityLabel={event.signatureValid ? 'Signature valid' : 'Signature invalid'}
            />
            <StatusBadge size="sm" tone={rejected ? 'down' : 'neutral'} label={formatStatusCode(event.responseStatus)} />
            <View style={styles.flex} />
            <Text mono variant="caption" tone="faint">
              {formatClock(event.receivedAt)}
            </Text>
          </View>
          <CodeBlock value={event.payload} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { borderWidth: hairlineWidth, borderRadius: radii.card, overflow: 'hidden' },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.md,
  },
  badges: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2 },
  flex: { flex: 1 },
});
