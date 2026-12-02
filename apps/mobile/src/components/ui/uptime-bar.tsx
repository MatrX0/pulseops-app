import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MetricsBucket } from '@pulseops/shared';
import { useTheme } from '@/theme';

/**
 * One segment per metrics bucket: emerald when every check passed, amber when
 * a few failed, crimson for a real outage, hairline grey where no checks ran.
 */
export const UptimeBar = memo(function UptimeBar({
  series,
  height = 22,
}: {
  series: readonly MetricsBucket[];
  height?: number;
}) {
  const theme = useTheme();
  return (
    <View
      style={[styles.row, { height }]}
      aria-hidden
    >
      {series.map((b) => {
        const ratio = b.checks === 0 ? -1 : b.failures / b.checks;
        const color =
          ratio < 0
            ? theme.colors.hairline
            : ratio === 0
              ? theme.colors.up
              : ratio < 0.25
                ? theme.colors.degraded
                : theme.colors.down;
        return <View key={b.bucketStart} style={[styles.segment, { backgroundColor: color }]} />;
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 2 },
  segment: { flex: 1, borderRadius: 1.5 },
});
