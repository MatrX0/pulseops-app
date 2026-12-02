import { RANGE_MS, type CheckCategory, type MetricsRange } from './enums';
import type { CheckResult, MetricsBucket, MonitorMetrics } from './schemas';

/** Linear-interpolated percentile (p in 0..100). Returns null for empty input. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const clamped = Math.min(100, Math.max(0, p));
  const rank = (clamped / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const lo = sorted[lower] as number;
  const hi = sorted[upper] as number;
  return lo + (hi - lo) * (rank - lower);
}

/** Uptime percentage of a set of checks. An empty set counts as fully up. */
export function uptimePercent(results: readonly Pick<CheckResult, 'isSuccess'>[]): number {
  if (results.length === 0) return 100;
  const ok = results.filter((r) => r.isSuccess).length;
  return (ok / results.length) * 100;
}

/** Maps a check to the bucket used by log filter chips. */
export function categorizeCheck(
  result: Pick<CheckResult, 'statusCode' | 'errorMessage'> & Partial<Pick<CheckResult, 'errorCategory'>>,
): CheckCategory {
  const { statusCode, errorMessage, errorCategory } = result;
  if (statusCode === null) {
    if (errorCategory === 'TIMEOUT') return 'timeout';
    return errorMessage !== null && /timeout|ETIMEDOUT/i.test(errorMessage) ? 'timeout' : 'error';
  }
  if (statusCode >= 500) return '5xx';
  if (statusCode >= 400) return '4xx';
  if (statusCode >= 300) return '3xx';
  return '2xx';
}

const round = (n: number | null): number | null => (n === null ? null : Math.round(n));

/**
 * Builds the `GET /monitors/:id/metrics` response from raw check rows.
 * Latency percentiles only consider successful checks: a timed-out request
 * has no meaningful response time.
 */
export function computeMonitorMetrics(
  monitorId: string,
  results: readonly CheckResult[],
  range: MetricsRange,
  now: number,
  bucketCount = 48,
): MonitorMetrics {
  const span = RANGE_MS[range];
  const from = now - span;
  const inRange = results.filter((r) => {
    const t = Date.parse(r.checkedAt);
    return t >= from && t <= now;
  });
  const okLatencies = inRange.filter((r) => r.isSuccess).map((r) => r.latencyMs);

  const bucketSize = span / bucketCount;
  const buckets: { latencies: number[]; checks: number; failures: number }[] = Array.from(
    { length: bucketCount },
    () => ({ latencies: [], checks: 0, failures: 0 }),
  );
  for (const r of inRange) {
    const idx = Math.min(bucketCount - 1, Math.floor((Date.parse(r.checkedAt) - from) / bucketSize));
    const bucket = buckets[idx];
    if (!bucket) continue;
    bucket.checks += 1;
    if (r.isSuccess) bucket.latencies.push(r.latencyMs);
    else bucket.failures += 1;
  }

  const series: MetricsBucket[] = buckets.map((b, i) => ({
    bucketStart: new Date(from + i * bucketSize).toISOString(),
    p50: round(percentile(b.latencies, 50)),
    p95: round(percentile(b.latencies, 95)),
    checks: b.checks,
    failures: b.failures,
  }));

  const avg =
    okLatencies.length === 0 ? null : okLatencies.reduce((a, b) => a + b, 0) / okLatencies.length;

  return {
    monitorId,
    range,
    p50: round(percentile(okLatencies, 50)),
    p95: round(percentile(okLatencies, 95)),
    avg: round(avg),
    uptimePct: uptimePercent(inRange),
    totalChecks: inRange.length,
    failedChecks: inRange.filter((r) => !r.isSuccess).length,
    series,
  };
}
