import { memo, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import type { MetricsBucket } from '@pulseops/shared';
import { spacing, useTheme } from '@/theme';
import { formatLatency } from '@/utils/format';
import { Text } from './text';

export interface LatencyChartProps {
  series: readonly MetricsBucket[];
  height?: number;
  /** Labels under the x axis, e.g. ['24h ago', '12h', 'now']. */
  xLabels: [string, string, string];
}

const AXIS_WIDTH = 44;
const FAIL_BAND = 10;

function niceCeil(value: number): number {
  if (value <= 0) return 100;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return nice * exp;
}

/** Builds an SVG path, breaking the line wherever a bucket has no data. */
function linePath(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
    pen = true;
  });
  return d.trim();
}

/** Response time chart: p50 solid, p95 dashed, failed checks as a crimson band under the plot. */
export const LatencyChart = memo(function LatencyChart({ series, height = 168, xLabels }: LatencyChartProps) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const plotWidth = Math.max(0, width - AXIS_WIDTH);
  const plotHeight = height - FAIL_BAND - spacing.sm;

  const { yMax, p50Path, p95Path, failures } = useMemo(() => {
    const peak = Math.max(0, ...series.map((b) => b.p95 ?? 0));
    const top = niceCeil(peak * 1.1);
    const step = series.length > 1 ? plotWidth / (series.length - 1) : 0;
    const x = (i: number) => i * step;
    const y = (v: number) => plotHeight - (v / top) * plotHeight;
    return {
      yMax: top,
      p50Path: linePath(series.map((b) => b.p50), x, y),
      p95Path: linePath(series.map((b) => b.p95), x, y),
      failures: series.map((b, i) => ({
        x: x(i),
        ratio: b.checks === 0 ? 0 : b.failures / b.checks,
      })),
    };
  }, [series, plotWidth, plotHeight]);

  const barWidth = series.length > 1 ? Math.max(2, plotWidth / series.length - 1) : 4;
  const gridValues = [yMax, yMax / 2, 0];

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Response time chart, p50 and p95 latency, scale up to ${formatLatency(yMax)}`}
    >
      <View onLayout={onLayout} style={{ height }}>
        {width > 0 ? (
          <>
            <Svg width={width} height={height}>
              {gridValues.map((v) => {
                const gy = plotHeight - (v / yMax) * plotHeight;
                return (
                  <Line
                    key={v}
                    x1={0}
                    x2={plotWidth}
                    y1={gy}
                    y2={gy}
                    stroke={theme.colors.hairline}
                    strokeWidth={1}
                  />
                );
              })}
              <Path
                d={p95Path}
                fill="none"
                stroke={theme.colors.accent}
                strokeOpacity={0.45}
                strokeWidth={1.25}
                strokeDasharray="4 3"
              />
              <Path d={p50Path} fill="none" stroke={theme.colors.accent} strokeWidth={2} strokeLinejoin="round" />
              {failures.map((f, i) =>
                f.ratio === 0 ? null : (
                  <Rect
                    key={i}
                    x={Math.max(0, f.x - barWidth / 2)}
                    y={height - FAIL_BAND}
                    width={barWidth}
                    height={FAIL_BAND}
                    rx={1}
                    fill={theme.colors.down}
                    fillOpacity={0.35 + 0.65 * f.ratio}
                  />
                ),
              )}
            </Svg>
            {gridValues.map((v) => (
              <Text
                key={v}
                mono
                variant="caption"
                tone="faint"
                style={[styles.axisLabel, { top: plotHeight - (v / yMax) * plotHeight - 8 }]}
              >
                {formatLatency(v)}
              </Text>
            ))}
          </>
        ) : null}
      </View>
      <View style={[styles.xAxis, { paddingRight: AXIS_WIDTH }]}>
        {xLabels.map((label) => (
          <Text key={label} mono variant="caption" tone="faint">
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  axisLabel: { position: 'absolute', right: 0, width: AXIS_WIDTH - 6, textAlign: 'right' },
  xAxis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs },
});
