import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { hairlineWidth, radii, spacing, useTheme, type Tone } from '@/theme';
import { useAlertNotice } from '@/hooks/use-simulator';
import { haptic } from '@/utils/haptics';
import { Icon, Text, useReducedMotion, type IconName } from './ui';

const AUTO_DISMISS_MS = 7000;

const LOOK: Record<'critical' | 'warning' | 'recovered', { tone: Tone; icon: IconName; label: string }> = {
  critical: { tone: 'down', icon: 'alert-octagon', label: 'Critical alert' },
  warning: { tone: 'degraded', icon: 'alert-triangle', label: 'Warning' },
  recovered: { tone: 'up', icon: 'check-circle', label: 'Recovered' },
};

/**
 * In-app stand-in for a push notification. Tapping it deep-links to the
 * incident, the same route a real FCM notification will open in week 3.
 */
export function AlertBanner() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reduced = useReducedMotion();
  const { alert, dismiss } = useAlertNotice();
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (alert === null) return;
    if (alert.kind === 'critical') haptic.error();
    else if (alert.kind === 'recovered') haptic.success();
    else haptic.warning();
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: reduced ? 0 : 240, useNativeDriver: true }).start();
    // Critical alerts stay until handled; recoveries and warnings clear themselves.
    if (alert.kind === 'critical') return;
    const timer = setTimeout(dismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [alert, dismiss, progress, reduced]);

  if (alert === null) return null;
  const look = LOOK[alert.kind];
  const ink = theme.tone(look.tone);

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.layer,
        {
          top: insets.top + spacing.sm,
          opacity: progress,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) }],
        },
      ]}
    >
      <View
        accessibilityRole="alert"
        style={[styles.banner, { backgroundColor: theme.colors.surface, borderColor: ink }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${look.label}. ${alert.title}. ${alert.body}`}
          accessibilityHint="Opens the incident"
          onPress={() => {
            dismiss();
            router.push({ pathname: '/incident/[id]', params: { id: alert.incidentId } });
          }}
          style={({ pressed }) => [styles.main, pressed && { opacity: 0.7 }]}
        >
          <View style={[styles.icon, { backgroundColor: theme.tint(look.tone) }]}>
            <Icon name={look.icon} size={18} color={ink} />
          </View>
          <View style={styles.text}>
            <Text variant="body" weight="semibold" numberOfLines={1}>
              {alert.title}
            </Text>
            <Text mono variant="caption" tone="muted" numberOfLines={2}>
              {alert.body}
            </Text>
          </View>
        </Pressable>
        <Pressable
          onPress={dismiss}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Dismiss alert"
          style={styles.dismiss}
        >
          <Icon name="x" size={16} tone="faint" />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: spacing.lg, right: spacing.lg, alignItems: 'center' },
  banner: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    paddingRight: spacing.md,
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  dismiss: { padding: spacing.xs },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
});
