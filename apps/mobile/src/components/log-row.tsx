import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { categorizeCheck, type CheckResult } from '@pulseops/shared';
import { checkCategoryTone, spacing, useTheme } from '@/theme';
import { formatClock, formatLatency, formatStatusCode } from '@/utils/format';
import { Text } from './ui';

/** One probe result: time, status, latency — and the error when it failed. */
export const LogRow = memo(function LogRow({ check, last = false }: { check: CheckResult; last?: boolean }) {
  const theme = useTheme();
  const tone = checkCategoryTone(categorizeCheck(check));
  const status = formatStatusCode(check.statusCode, check.errorMessage);

  return (
    <View
      accessible
      accessibilityLabel={`${formatClock(check.checkedAt)}, ${status}, ${formatLatency(check.latencyMs)}`}
      style={[
        styles.row,
        !last && { borderBottomColor: theme.colors.hairline, borderBottomWidth: StyleSheet.hairlineWidth },
      ]}
    >
      <Text mono variant="small" tone="faint" style={styles.time}>
        {formatClock(check.checkedAt)}
      </Text>
      <View style={[styles.dot, { backgroundColor: theme.tone(tone) }]} />
      <View style={styles.main}>
        <Text mono variant="small" tone={check.isSuccess ? 'default' : tone} numberOfLines={1}>
          {status}
        </Text>
        {check.isSuccess || check.errorMessage === null || check.statusCode !== null ? null : (
          <Text mono variant="caption" tone="muted" numberOfLines={1}>
            {check.errorMessage}
          </Text>
        )}
      </View>
      <Text mono variant="small" tone={check.isSuccess ? 'muted' : tone} style={styles.latency}>
        {formatLatency(check.latencyMs)}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm + 2 },
  time: { width: 70 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  main: { flex: 1, minWidth: 0 },
  latency: { minWidth: 60, textAlign: 'right' },
});
