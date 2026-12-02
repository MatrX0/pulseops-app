import { memo, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Polyline } from 'react-native-svg';
import type { SparkPoint } from '@pulseops/shared';
import { useTheme, type Tone } from '@/theme';

export interface LatencySparklineProps {
  points: readonly SparkPoint[];
  height?: number;
  tone?: Tone;
  /** Fixed width; omit to fill the parent. */
  width?: number;
}

/**
 * Mini latency trace. Successful checks draw the line; failed checks are
 * marked as crimson ticks on the baseline so outages are visible even though
 * they have no meaningful latency.
 */
export const LatencySparkline = memo(function LatencySparkline({
  points,
  height = 28,
  tone = 'accent',
  width: fixedWidth,
}: LatencySparklineProps) {
  const theme = useTheme();
  const [measured, setMeasured] = useState(0);
  const width = fixedWidth ?? measured;
  const onLayout = (e: LayoutChangeEvent) => setMeasured(e.nativeEvent.layout.width);

  const stroke = theme.tone(tone);
  const ok = points.filter((p) => p.isSuccess).map((p) => p.latencyMs);
  const max = Math.max(1, ...ok);
  const min = Math.min(max, ...ok);
  const span = Math.max(1, max - min);
  const step = points.length > 1 ? width / (points.length - 1) : 0;
  const pad = 2;
  const y = (ms: number) => pad + (1 - (ms - min) / span) * (height - pad * 2 - 3);

  const coords = points
    .map((p, i) => (p.isSuccess ? `${(i * step).toFixed(1)},${y(p.latencyMs).toFixed(1)}` : null))
    .filter((c): c is string => c !== null)
    .join(' ');

  return (
    <View
      onLayout={fixedWidth === undefined ? onLayout : undefined}
      style={{ height, width: fixedWidth ?? '100%' }}
      aria-hidden
    >
      {width > 0 ? (
        <Svg width={width} height={height}>
          <Polyline
            points={coords}
            fill="none"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {points.map((p, i) =>
            p.isSuccess ? null : (
              <Line
                key={i}
                x1={i * step}
                x2={i * step}
                y1={height - 7}
                y2={height}
                stroke={theme.colors.down}
                strokeWidth={2}
              />
            ),
          )}
        </Svg>
      ) : null}
    </View>
  );
});
