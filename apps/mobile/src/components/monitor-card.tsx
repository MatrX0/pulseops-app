import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MonitorSummary } from '@pulseops/shared';
import { monitorStatusTone, spacing } from '@/theme';
import { displayUrl, formatInterval, formatLatency, formatUptime } from '@/utils/format';
import { Card, Icon, LatencySparkline, MonitorStatusBadge, SslBadge, Text } from './ui';

export interface MonitorCardProps {
  monitor: MonitorSummary;
  now: number;
  onPress: (monitorId: string) => void;
}

export const MonitorCard = memo(function MonitorCard({ monitor, now, onPress }: MonitorCardProps) {
  const tone = monitorStatusTone(monitor.currentStatus);
  const paused = monitor.currentStatus === 'PAUSED';
  const failing = !paused && monitor.consecutiveFailures > 0;
  const confirmed = Math.min(monitor.consecutiveFailures, monitor.failureThreshold);

  return (
    <Card
      rail={tone}
      onPress={() => onPress(monitor.id)}
      accessibilityLabel={`${monitor.name}, ${monitor.currentStatus.toLowerCase()}, last response ${formatLatency(monitor.lastLatencyMs)}`}
      accessibilityHint="Opens latency history and recent checks"
      style={styles.card}
    >
      <View style={styles.top}>
        <Text variant="body" weight="semibold" numberOfLines={1} style={styles.flex}>
          {monitor.name}
        </Text>
        <MonitorStatusBadge status={monitor.currentStatus} />
      </View>

      <Text mono variant="small" tone="muted" numberOfLines={1}>
        {monitor.method} {displayUrl(monitor.url)}
      </Text>

      <View style={[styles.trace, paused && styles.dimmed]}>
        <View style={styles.flex}>
          <LatencySparkline points={monitor.sparkline} tone={paused ? 'paused' : 'accent'} />
        </View>
        <Text mono weight="medium" variant="body" style={styles.latency} tone={failing ? tone : 'default'}>
          {paused ? '—' : formatLatency(monitor.lastLatencyMs)}
        </Text>
      </View>

      <View style={styles.meta}>
        <Text mono variant="caption" tone="muted" numberOfLines={1}>
          {formatUptime(monitor.uptime24h)}
          <Text variant="caption" tone="faint">
            {' 24h'}
          </Text>
        </Text>
        <View style={styles.interval} accessibilityLabel={`Checked every ${formatInterval(monitor.intervalSec)}`}>
          <Icon name="clock" size={11} tone="faint" />
          <Text mono variant="caption" tone="muted">
            {formatInterval(monitor.intervalSec)}
          </Text>
        </View>
        <View style={styles.flex} />
        {failing ? (
          <Text mono variant="caption" tone={tone} numberOfLines={1}>
            {confirmed}/{monitor.failureThreshold} failed
          </Text>
        ) : null}
        <SslBadge sslExpiresAt={monitor.sslExpiresAt} now={now} size="sm" />
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  card: { gap: spacing.sm, paddingLeft: spacing.lg + 3 },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  trace: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md, marginTop: spacing.xs },
  dimmed: { opacity: 0.5 },
  latency: { minWidth: 64, textAlign: 'right' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  interval: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
