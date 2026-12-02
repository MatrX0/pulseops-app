import { memo, useEffect, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme';
import type { PulseBeat } from '@/services/data-source';
import { useReducedMotion } from './use-reduced-motion';

export interface PulseStripProps {
  beats: readonly PulseBeat[];
  /** Number of slots the strip always shows; older beats scroll off the left. */
  slots?: number;
  height?: number;
}

/**
 * The dashboard's signature element: every probe across the fleet as one
 * scrolling trace. Bar height follows latency (log scale), colour follows
 * outcome. The newest beat fades in so the strip visibly "beats".
 */
export const PulseStrip = memo(function PulseStrip({ beats, slots = 72, height = 52 }: PulseStripProps) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const visible = beats.slice(-slots);
  const empty = Math.max(0, slots - visible.length);
  const maxLog = Math.log(Math.max(2, ...visible.map((b) => b.latencyMs)));
  const lastId = visible[visible.length - 1]?.checkId;

  return (
    <View
      style={[styles.strip, { height }]}
      aria-hidden
    >
      {Array.from({ length: empty }, (_, i) => (
        <View key={`empty-${i}`} style={[styles.slot, { height: 3, backgroundColor: theme.colors.hairline }]} />
      ))}
      {visible.map((beat) => {
        const color = beat.isSuccess
          ? theme.colors.up
          : beat.degraded
            ? theme.colors.degraded
            : theme.colors.down;
        const ratio = beat.isSuccess ? Math.log(Math.max(2, beat.latencyMs)) / maxLog : 1;
        const barHeight = Math.max(4, Math.round(ratio * height));
        return (
          <Beat
            key={beat.checkId}
            color={color}
            height={barHeight}
            animate={!reduced && beat.checkId === lastId}
            dim={beat.isSuccess}
          />
        );
      })}
    </View>
  );
});

function Beat({ color, height, animate, dim }: { color: string; height: number; animate: boolean; dim: boolean }) {
  const [opacity] = useState(() => new Animated.Value(animate ? 0 : 1));

  // Beats are keyed by check id, so this runs once when the newest beat mounts.
  useEffect(() => {
    if (!animate) return;
    Animated.timing(opacity, { toValue: 1, duration: 420, useNativeDriver: true }).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only flash
  }, []);

  return (
    <Animated.View
      style={[
        styles.slot,
        {
          height,
          backgroundColor: color,
          opacity: dim ? Animated.multiply(opacity, 0.78) : opacity,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  slot: { flex: 1, borderRadius: 1 },
});
