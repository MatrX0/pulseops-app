import { useEffect, useState } from 'react';
import { Animated, StyleSheet, View, type DimensionValue } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme } from '@/theme';
import { useReducedMotion } from './use-reduced-motion';

export function SkeletonBlock({
  width = '100%',
  height = 14,
  radius = radii.token,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(0.55));

  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.55, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reduced]);

  return (
    <Animated.View
      aria-hidden
      style={{
        width,
        height,
        borderRadius: radius,
        backgroundColor: theme.colors.surfaceRaised,
        opacity: reduced ? 0.8 : opacity,
      }}
    />
  );
}

/** Placeholder shaped like a monitor/incident card. */
export function SkeletonCard() {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel="Loading"
      style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.hairline }]}
    >
      <View style={styles.row}>
        <SkeletonBlock width="46%" height={16} />
        <SkeletonBlock width={56} height={18} />
      </View>
      <SkeletonBlock width="64%" height={12} />
      <SkeletonBlock width="100%" height={28} />
    </View>
  );
}

export function SkeletonList({ count = 4 }: { count?: number }) {
  return (
    <View style={styles.list}>
      {Array.from({ length: count }, (_, i) => (
        <SkeletonCard key={i} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  list: { gap: spacing.sm },
});
