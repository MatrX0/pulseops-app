import { StyleSheet, View } from 'react-native';
import { useConnection } from '@/hooks/use-connection';
import { hairlineWidth, radii, spacing, useTheme } from '@/theme';
import { Button, Icon, Text } from './ui';

/** Live mode only: says when updates aren't real-time, and why. Renders nothing when healthy. */
export function ConnectionBanner() {
  const theme = useTheme();
  const { connection, error, refreshing, refresh } = useConnection();
  if (connection === 'demo') return null;

  const problem =
    error !== null
      ? { title: "Can't reach the PulseOps API", body: error }
      : connection === 'reconnecting'
        ? { title: 'Live updates paused', body: 'Reconnecting to the event stream. Data refreshes every minute meanwhile.' }
        : null;
  if (problem === null) return null;

  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.box, { backgroundColor: theme.tint('degraded'), borderColor: theme.colors.degraded }]}
    >
      <Icon name="wifi-off" size={16} tone="degraded" />
      <View style={styles.text}>
        <Text variant="small" weight="medium">
          {problem.title}
        </Text>
        <Text variant="caption" tone="muted">
          {problem.body}
        </Text>
      </View>
      {error !== null ? <Button label="Retry" size="sm" variant="ghost" loading={refreshing} onPress={() => void refresh()} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    padding: spacing.md,
  },
  text: { flex: 1, gap: 2 },
});
