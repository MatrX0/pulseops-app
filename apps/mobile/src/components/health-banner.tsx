import { StyleSheet, View } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme } from '@/theme';
import type { PulseBeat } from '@/services/data-source';
import type { FleetKpis } from '@/hooks/use-monitors';
import { PulseStrip, SkeletonBlock, Text } from './ui';

function headline(kpis: FleetKpis): string {
  if (kpis.total === 0) return 'No monitors yet';
  if (kpis.active === 0) return 'Every monitor is paused';
  if (kpis.needsAttention === 0) return `All ${kpis.active} active services are healthy`;
  if (kpis.needsAttention === 1) return `1 of ${kpis.total} services needs attention`;
  return `${kpis.needsAttention} of ${kpis.total} services need attention`;
}

/** Fleet health at a glance: one sentence plus the live Pulse Strip. */
export function HealthBanner({ kpis, pulse, loading }: { kpis: FleetKpis; pulse: readonly PulseBeat[]; loading: boolean }) {
  const theme = useTheme();
  const tone = kpis.needsAttention > 0 ? (kpis.activeIncidents > 0 ? 'down' : 'degraded') : 'up';

  return (
    <View style={[styles.box, { backgroundColor: theme.colors.surface, borderColor: theme.colors.hairline }]}>
      <View style={styles.head}>
        <View style={[styles.signal, { backgroundColor: theme.tone(tone) }]} />
        {loading ? (
          <SkeletonBlock width="70%" height={20} />
        ) : (
          <Text variant="title" weight="semibold" accessibilityRole="header" style={styles.flex}>
            {headline(kpis)}
          </Text>
        )}
      </View>
      <PulseStrip beats={loading ? [] : pulse} />
      <View style={styles.legend}>
        <Text variant="caption" tone="faint">
          Last 72 checks across all monitors, height is response time
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  signal: { width: 8, height: 8, borderRadius: 4 },
  flex: { flex: 1 },
  legend: { flexDirection: 'row' },
});
