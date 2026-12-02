import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { sslDaysRemaining, type CheckResult, type MetricsRange } from '@pulseops/shared';
import { LogRow } from '@/components/log-row';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LatencyChart,
  MetricCard,
  MonitorStatusBadge,
  ScreenHeader,
  SegmentedControl,
  SkeletonBlock,
  SkeletonList,
  SslBadge,
  Text,
  UptimeBar,
} from '@/components/ui';
import { useMonitorDetail } from '@/hooks/use-monitor-detail';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { spacing, useTheme } from '@/theme';
import {
  displayUrl,
  formatDateTime,
  formatDuration,
  formatInterval,
  formatLatency,
  formatStatusCode,
  formatUptime,
} from '@/utils/format';
import { haptic } from '@/utils/haptics';

const RANGES = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
] as const;

const X_LABELS: Record<MetricsRange, [string, string, string]> = {
  '24h': ['24h ago', '12h', 'now'],
  '7d': ['7d ago', '3.5d', 'now'],
};

function Fact({ label, value, children }: { label: string; value?: string; children?: ReactNode }) {
  return (
    <View style={styles.fact}>
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      {children ?? (
        <Text mono variant="body" weight="medium">
          {value}
        </Text>
      )}
    </View>
  );
}

function describeCheck(result: CheckResult): string {
  const status = formatStatusCode(result.statusCode, result.errorMessage);
  return result.isSuccess
    ? `Check passed: ${status} in ${formatLatency(result.latencyMs)}`
    : `Check failed: ${status} after ${formatLatency(result.latencyMs)}`;
}

export function MonitorDetailScreen({ monitorId }: { monitorId: string }) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useScreenInsets();
  const [range, setRange] = useState<MetricsRange>('24h');
  const [lastManual, setLastManual] = useState<CheckResult | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const detail = useMonitorDetail(monitorId, range);
  const { monitor, metrics, recentChecks, openIncident, now, isLoading } = detail;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!isLoading && monitor === undefined) {
    return (
      <View style={[styles.root, styles.missing, { backgroundColor: theme.colors.bg, paddingTop: insets.paddingTop }]}>
        {detail.loadError !== null ? (
          <ErrorState title="Couldn't load this monitor" body={detail.loadError} onRetry={detail.retryLoad} />
        ) : (
        <EmptyState
          icon="help-circle"
          title="Monitor not found"
          body="It may have been deleted, or the link is out of date."
          action={<Button label="Back to monitors" variant="secondary" onPress={() => router.replace('/')} />}
        />
        )}
      </View>
    );
  }

  const runCheck = async () => {
    haptic.tap();
    setActionError(null);
    try {
      const result = await detail.runCheckNow();
      setLastManual(result);
      if (result !== null) (result.isSuccess ? haptic.success : haptic.error)();
    } catch (err) {
      haptic.error();
      setActionError(err instanceof Error ? err.message : 'The check could not run');
    }
  };

  const paused = monitor?.currentStatus === 'PAUSED';
  const sslDays = monitor === undefined ? null : sslDaysRemaining(monitor.sslExpiresAt, now);

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: theme.colors.bg }]}
      contentInsetAdjustmentBehavior={insets.contentInsetAdjustmentBehavior}
      contentContainerStyle={[styles.content, { paddingTop: insets.paddingTop, paddingBottom: insets.paddingBottom }]}
    >
      <ScreenHeader
        title={monitor?.name ?? 'Loading'}
        onBack={back}
        subtitle={
          monitor === undefined ? (
            <SkeletonBlock width="60%" height={14} />
          ) : (
            <Text mono variant="small" tone="muted" numberOfLines={1}>
              {monitor.method} {displayUrl(monitor.url)}
            </Text>
          )
        }
        right={monitor === undefined ? undefined : <MonitorStatusBadge status={monitor.currentStatus} />}
      />

      {openIncident === undefined ? null : (
        <Card
          rail={openIncident.severity === 'CRITICAL' ? 'down' : 'degraded'}
          onPress={() => router.push({ pathname: '/incident/[id]', params: { id: openIncident.id } })}
          accessibilityLabel={`Open incident: ${openIncident.cause}`}
          style={styles.incident}
        >
          <Text variant="small" tone="muted">
            {openIncident.status === 'ACKNOWLEDGED' ? 'Acknowledged incident' : 'Open incident'}, running for{' '}
            {formatDuration(now - Date.parse(openIncident.startedAt))}
          </Text>
          <Text mono variant="body" weight="medium" tone={openIncident.severity === 'CRITICAL' ? 'down' : 'degraded'}>
            {openIncident.cause}
          </Text>
        </Card>
      )}

      {detail.isOutageSimulated ? (
        <Text variant="small" tone="degraded">
          The outage simulator is forcing this monitor to fail. Turn it off in Console, Settings.
        </Text>
      ) : null}

      <SegmentedControl mono options={RANGES} value={range} onChange={setRange} accessibilityLabel="Time range" />

      <View style={styles.kpis}>
        <MetricCard label="p50" value={formatLatency(metrics?.p50)} loading={isLoading} />
        <MetricCard label="p95" value={formatLatency(metrics?.p95)} loading={isLoading} />
        <MetricCard
          label={`Uptime, ${range}`}
          value={formatUptime(metrics?.uptimePct)}
          loading={isLoading}
          tone={metrics !== null && metrics.uptimePct < 99 ? 'degraded' : undefined}
        />
      </View>

      <Card style={styles.section}>
        <View style={styles.sectionHead}>
          <Text variant="body" weight="semibold" accessibilityRole="header">
            Response time
          </Text>
          <View style={styles.legend}>
            <View style={[styles.legendSolid, { backgroundColor: theme.colors.accent }]} />
            <Text variant="caption" tone="muted">
              p50
            </Text>
            <View style={[styles.legendDash, { borderColor: theme.colors.accent }]} />
            <Text variant="caption" tone="muted">
              p95
            </Text>
            <View style={[styles.legendFail, { backgroundColor: theme.colors.down }]} />
            <Text variant="caption" tone="muted">
              failed
            </Text>
          </View>
        </View>
        {metrics === null && detail.metricsError !== null ? (
          <ErrorState title="Couldn't load latency history" body={detail.metricsError} onRetry={detail.retryMetrics} />
        ) : metrics === null || isLoading ? (
          <SkeletonBlock height={168} />
        ) : (
          <LatencyChart series={metrics.series} xLabels={X_LABELS[range]} />
        )}
      </Card>

      <Card style={styles.section}>
        <View style={styles.sectionHead}>
          <Text variant="body" weight="semibold" accessibilityRole="header">
            Availability
          </Text>
          {metrics === null ? null : (
            <Text variant="caption" tone="muted">
              <Text mono variant="caption" tone={metrics.failedChecks > 0 ? 'down' : 'default'}>
                {metrics.failedChecks}
              </Text>{' '}
              failed of{' '}
              <Text mono variant="caption" tone="default">
                {metrics.totalChecks}
              </Text>{' '}
              checks
            </Text>
          )}
        </View>
        {metrics === null || isLoading ? <SkeletonBlock height={22} /> : <UptimeBar series={metrics.series} />}
      </Card>

      {monitor === undefined ? null : (
        <Card style={styles.facts}>
          <Fact label="Checked every" value={formatInterval(monitor.intervalSec)} />
          <Fact label="Timeout" value={`${monitor.timeoutMs}ms`} />
          <Fact label="Expects" value={formatStatusCode(monitor.expectedStatus)} />
          <Fact label="Alerts after" value={`${monitor.failureThreshold} failed checks`} />
          <Fact label="Resolves after" value={`${monitor.recoveryThreshold} good checks`} />
          <Fact label="SSL certificate">
            {!monitor.url.startsWith('https://') ? (
              <Text variant="body" tone="muted">
                Not using HTTPS
              </Text>
            ) : sslDays === null ? (
              <Text variant="body" tone="muted">
                {monitor.sslCheckedAt === null ? 'Inspecting certificate…' : 'Certificate could not be read'}
              </Text>
            ) : (
              <View style={styles.sslBlock}>
                <View style={styles.ssl}>
                  <SslBadge sslExpiresAt={monitor.sslExpiresAt} now={now} />
                  <Text mono variant="small" tone="muted">
                    {monitor.sslExpiresAt === null ? '' : formatDateTime(monitor.sslExpiresAt)}
                  </Text>
                </View>
                {monitor.sslIssuer === null ? null : (
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {monitor.sslSubject ?? 'certificate'} · issued by {monitor.sslIssuer}
                  </Text>
                )}
              </View>
            )}
          </Fact>
          <Fact label="Last check" value={monitor.lastCheckedAt === null ? 'never' : formatDateTime(monitor.lastCheckedAt)} />
        </Card>
      )}

      <View style={styles.actions}>
        <View style={styles.flex}>
          <Button
            label="Run check now"
            icon="refresh-cw"
            fullWidth
            loading={detail.isChecking}
            disabled={paused || monitor === undefined}
            onPress={runCheck}
          />
        </View>
        <Button
          label={paused ? 'Resume' : 'Pause'}
          icon={paused ? 'play' : 'pause'}
          variant="secondary"
          loading={detail.isUpdatingPause}
          disabled={monitor === undefined}
          onPress={() => {
            haptic.tap();
            setActionError(null);
            detail.setPaused(!paused).catch((err: unknown) => {
              setActionError(err instanceof Error ? err.message : 'Could not update the monitor');
            });
          }}
        />
      </View>
      {actionError === null ? null : (
        <Text variant="small" tone="down" accessibilityLiveRegion="polite">
          {actionError}
        </Text>
      )}
      {lastManual === null ? null : (
        <Text
          mono
          variant="small"
          tone={lastManual.isSuccess ? 'up' : 'down'}
          accessibilityLiveRegion="polite"
        >
          {describeCheck(lastManual)}
        </Text>
      )}

      <View style={styles.sectionHead}>
        <Text variant="title" weight="semibold" accessibilityRole="header">
          Recent checks
        </Text>
        <Text variant="caption" tone="faint">
          newest first
        </Text>
      </View>
      {isLoading ? (
        <SkeletonList count={2} />
      ) : (
        <Card style={styles.log}>
          {recentChecks.length === 0 ? (
            <Text variant="small" tone="muted">
              No checks yet. Run one now to see the first result.
            </Text>
          ) : (
            recentChecks.map((check, i) => (
              <LogRow key={check.id} check={check} last={i === recentChecks.length - 1} />
            ))
          )}
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  missing: { paddingHorizontal: spacing.lg },
  content: { paddingHorizontal: spacing.lg, gap: spacing.lg, width: '100%', maxWidth: 720, alignSelf: 'center' },
  incident: { gap: spacing.xs, paddingLeft: spacing.lg + 3 },
  kpis: { flexDirection: 'row', gap: spacing.sm },
  section: { gap: spacing.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  legend: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2 },
  legendSolid: { width: 14, height: 2, borderRadius: 1, marginLeft: spacing.xs },
  legendDash: { width: 14, height: 0, borderTopWidth: 1.5, borderStyle: 'dashed', marginLeft: spacing.xs },
  legendFail: { width: 6, height: 8, borderRadius: 1, marginLeft: spacing.xs },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.lg, columnGap: spacing.lg },
  fact: { width: '46%', gap: 2 },
  ssl: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  sslBlock: { gap: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  log: { paddingVertical: spacing.xs },
});
