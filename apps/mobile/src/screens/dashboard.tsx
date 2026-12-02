import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import type { MonitorSummary } from '@pulseops/shared';
import { AddMonitorSheet } from '@/components/add-monitor-sheet';
import { ConnectionBanner } from '@/components/connection-banner';
import { HealthBanner } from '@/components/health-banner';
import { MonitorCard } from '@/components/monitor-card';
import {
  Button,
  EmptyState,
  FilterChips,
  Icon,
  MetricCard,
  ScreenHeader,
  SearchField,
  SkeletonList,
  type FilterOption,
} from '@/components/ui';
import { useConnection } from '@/hooks/use-connection';
import { useMonitors, type MonitorFilter } from '@/hooks/use-monitors';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { useDataMode } from '@/hooks/use-simulator';
import { hairlineWidth, spacing, useTheme } from '@/theme';
import { formatLatency, formatUptime } from '@/utils/format';

const EMPTY_COPY: Record<MonitorFilter, { title: string; body: string }> = {
  all: { title: 'No monitors match', body: 'Try a different name or URL.' },
  down: { title: 'Nothing is down', body: 'Monitors appear here once they cross their failure threshold.' },
  degraded: { title: 'Nothing is degraded', body: 'A monitor turns DEGRADED after its first failed check.' },
  ssl: { title: 'Certificates look fine', body: 'Certificates expiring within 14 days show up here.' },
};

export function DashboardScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useScreenInsets();
  const mode = useDataMode();
  const { refreshing, refresh } = useConnection();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MonitorFilter>('all');
  const [adding, setAdding] = useState(false);
  const { isLoading, monitors, counts, kpis, pulse, now, createMonitor } = useMonitors({ query, filter });

  const openMonitor = useCallback(
    (id: string) => router.push({ pathname: '/monitor/[id]', params: { id } }),
    [router],
  );

  const filterOptions = useMemo<FilterOption<MonitorFilter>[]>(
    () => [
      { value: 'all', label: 'All', count: counts.all },
      { value: 'down', label: 'Down', count: counts.down, tone: 'down' },
      { value: 'degraded', label: 'Degraded', count: counts.degraded, tone: 'degraded' },
      { value: 'ssl', label: 'SSL warning', count: counts.ssl, tone: 'degraded' },
    ],
    [counts],
  );

  const renderItem = useCallback(
    ({ item }: { item: MonitorSummary }) => <MonitorCard monitor={item} now={now} onPress={openMonitor} />,
    [now, openMonitor],
  );

  const header = (
    <View style={styles.header}>
      <ScreenHeader
        title="Monitors"
        subtitle={mode === 'demo' ? 'Demo workspace with sample data' : 'Live from your PulseOps server'}
        right={
          <Pressable
            onPress={() => setAdding(true)}
            accessibilityRole="button"
            accessibilityLabel="Add monitor"
            hitSlop={8}
            style={({ pressed }) => [
              styles.add,
              {
                borderColor: theme.colors.hairlineStrong,
                backgroundColor: pressed ? theme.colors.surfaceRaised : theme.colors.surface,
              },
            ]}
          >
            <Icon name="plus" size={20} tone="accent" />
          </Pressable>
        }
      />
      <ConnectionBanner />
      <HealthBanner kpis={kpis} pulse={pulse} loading={isLoading} />
      <View style={styles.kpis}>
        <MetricCard
          label="Uptime, 24h"
          value={formatUptime(kpis.uptimePct)}
          loading={isLoading}
          tone={kpis.uptimePct !== null && kpis.uptimePct < 99 ? 'degraded' : undefined}
        />
        <MetricCard label="Avg response" value={formatLatency(kpis.avgLatencyMs)} loading={isLoading} />
        <MetricCard
          label="Open incidents"
          value={String(kpis.activeIncidents)}
          loading={isLoading}
          tone={kpis.activeIncidents > 0 ? 'down' : 'up'}
        />
      </View>
      <SearchField value={query} onChangeText={setQuery} placeholder="Search by name or URL" />
      <FilterChips options={filterOptions} value={filter} onChange={setFilter} accessibilityLabel="Filter monitors" />
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.bg }]}>
      <FlashList
        data={isLoading ? [] : monitors}
        keyExtractor={(m) => m.id}
        renderItem={renderItem}
        extraData={now}
        ListHeaderComponent={header}
        ListEmptyComponent={
          isLoading ? (
            <SkeletonList count={4} />
          ) : counts.all === 0 ? (
            <EmptyState
              icon="activity"
              tone="accent"
              title="Add your first monitor"
              body="Point PulseOps at a health endpoint. It checks every 30 seconds to 5 minutes and alerts you only after consecutive failures."
              action={<Button label="Add monitor" icon="plus" size="sm" onPress={() => setAdding(true)} />}
            />
          ) : (
            <EmptyState
              icon={filter === 'all' ? 'search' : 'check-circle'}
              tone={filter === 'all' ? 'neutral' : 'up'}
              title={EMPTY_COPY[filter].title}
              body={EMPTY_COPY[filter].body}
              action={
                query !== '' || filter !== 'all' ? (
                  <Button
                    label="Clear filters"
                    variant="ghost"
                    size="sm"
                    onPress={() => {
                      setQuery('');
                      setFilter('all');
                    }}
                  />
                ) : undefined
              }
            />
          )
        }
        ItemSeparatorComponent={Separator}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          mode === 'live' ? (
            <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.colors.accent} />
          ) : undefined
        }
        contentInsetAdjustmentBehavior={insets.contentInsetAdjustmentBehavior}
        contentContainerStyle={{
          paddingTop: insets.paddingTop,
          paddingBottom: insets.paddingBottom,
          paddingHorizontal: spacing.lg,
        }}
      />
      <AddMonitorSheet visible={adding} onClose={() => setAdding(false)} onCreate={createMonitor} />
    </View>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { gap: spacing.lg, paddingBottom: spacing.md },
  add: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpis: { flexDirection: 'row', gap: spacing.sm },
  separator: { height: spacing.sm },
});
