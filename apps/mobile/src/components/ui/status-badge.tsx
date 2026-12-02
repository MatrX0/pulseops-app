import { StyleSheet, View } from 'react-native';
import {
  sslDaysRemaining,
  sslHealth,
  type IncidentStatus,
  type MonitorStatus,
  type Severity,
} from '@pulseops/shared';
import {
  incidentStatusTone,
  monitorStatusTone,
  radii,
  severityTone,
  spacing,
  useTheme,
  type Tone,
} from '@/theme';
import { Text } from './text';

export interface StatusBadgeProps {
  label: string;
  tone: Tone;
  /** Leading dot: used for live states (monitor status), omitted for categorical tags. */
  dot?: boolean;
  size?: 'sm' | 'md';
  accessibilityLabel?: string;
}

export function StatusBadge({ label, tone, dot = false, size = 'md', accessibilityLabel }: StatusBadgeProps) {
  const theme = useTheme();
  const ink = theme.tone(tone);
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel ?? label}
      style={[
        styles.badge,
        size === 'sm' ? styles.sm : styles.md,
        { backgroundColor: theme.tint(tone) },
      ]}
    >
      {dot ? <View style={[styles.dot, { backgroundColor: ink }]} /> : null}
      <Text mono weight="medium" variant="caption" color={ink} style={size === 'sm' ? styles.smText : undefined}>
        {label}
      </Text>
    </View>
  );
}

export function MonitorStatusBadge({ status, size }: { status: MonitorStatus; size?: 'sm' | 'md' }) {
  return (
    <StatusBadge
      label={status}
      tone={monitorStatusTone(status)}
      dot
      size={size}
      accessibilityLabel={`Status ${status.toLowerCase()}`}
    />
  );
}

export function SeverityBadge({ severity, size }: { severity: Severity; size?: 'sm' | 'md' }) {
  return <StatusBadge label={severity} tone={severityTone(severity)} size={size} />;
}

export function IncidentStatusBadge({ status, size }: { status: IncidentStatus; size?: 'sm' | 'md' }) {
  return <StatusBadge label={status} tone={incidentStatusTone(status)} size={size} />;
}

/** `SSL 64d` / `SSL 5d` (amber) / `SSL EXPIRED` (crimson). Renders nothing without a certificate. */
export function SslBadge({
  sslExpiresAt,
  now,
  size,
}: {
  sslExpiresAt: string | null;
  now: number;
  size?: 'sm' | 'md';
}) {
  const health = sslHealth(sslExpiresAt, now);
  if (health === 'none') return null;
  const days = sslDaysRemaining(sslExpiresAt, now) ?? 0;
  const tone: Tone = health === 'ok' ? 'neutral' : health === 'warning' ? 'degraded' : 'down';
  return (
    <StatusBadge
      label={health === 'expired' ? 'SSL EXPIRED' : `SSL ${days}d`}
      tone={tone}
      size={size}
      accessibilityLabel={
        health === 'expired' ? 'SSL certificate expired' : `SSL certificate expires in ${days} days`
      }
    />
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radii.token,
    gap: spacing.xs + 2,
  },
  md: { paddingHorizontal: spacing.sm, paddingVertical: 3 },
  sm: { paddingHorizontal: 6, paddingVertical: 1 },
  smText: { fontSize: 10, lineHeight: 14 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
