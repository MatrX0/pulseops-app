import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import type { Incident } from '@pulseops/shared';
import { IncidentCard } from '@/components/incident-card';
import { EmptyState, FilterChips, ScreenHeader, SkeletonList, Text, type FilterOption } from '@/components/ui';
import { useIncidents, type SeverityFilter } from '@/hooks/use-incidents';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { spacing, useTheme } from '@/theme';
import { haptic } from '@/utils/haptics';

type Row =
  | { type: 'section'; key: string; title: string; count: number }
  | { type: 'incident'; key: string; incident: Incident; connector: boolean }
  | { type: 'empty'; key: string };

function subtitle(active: Incident[]): string {
  if (active.length === 0) return 'Nothing needs you right now';
  const waiting = active.filter((i) => i.status === 'OPEN').length;
  const open = `${active.length} open`;
  if (waiting === 0) return `${open}, all acknowledged`;
  return `${open}, ${waiting} waiting for acknowledgement`;
}

export function IncidentsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useScreenInsets();
  const [severity, setSeverity] = useState<SeverityFilter>('all');
  const { isLoading, active, resolved, counts, now, acknowledge, acknowledgingId } = useIncidents({ severity });

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [{ type: 'section', key: 's-active', title: 'Active', count: active.length }];
    if (active.length === 0) out.push({ type: 'empty', key: 'empty' });
    active.forEach((incident, i) =>
      out.push({ type: 'incident', key: incident.id, incident, connector: i < active.length - 1 }),
    );
    out.push({ type: 'section', key: 's-resolved', title: 'Resolved', count: resolved.length });
    resolved.forEach((incident, i) =>
      out.push({ type: 'incident', key: incident.id, incident, connector: i < resolved.length - 1 }),
    );
    return out;
  }, [active, resolved]);

  const filterOptions = useMemo<FilterOption<SeverityFilter>[]>(
    () => [
      { value: 'all', label: 'All', count: counts.all },
      { value: 'CRITICAL', label: 'Critical', count: counts.CRITICAL, tone: 'down' },
      { value: 'WARNING', label: 'Warning', count: counts.WARNING, tone: 'degraded' },
    ],
    [counts],
  );

  const openIncident = useCallback(
    (id: string) => router.push({ pathname: '/incident/[id]', params: { id } }),
    [router],
  );
  const onAcknowledge = useCallback(
    (id: string) => {
      haptic.success();
      void acknowledge(id);
    },
    [acknowledge],
  );

  const renderItem = useCallback(
    ({ item }: { item: Row }) => {
      switch (item.type) {
        case 'section':
          return (
            <View style={styles.section}>
              <Text variant="title" weight="semibold" accessibilityRole="header">
                {item.title}
              </Text>
              <Text mono variant="small" tone="muted">
                {item.count}
              </Text>
            </View>
          );
        case 'empty':
          return (
            <EmptyState
              icon="check-circle"
              tone="up"
              title="No open incidents"
              body="Every monitor is passing its checks. An incident opens here as soon as a monitor crosses its failure threshold."
            />
          );
        case 'incident':
          return (
            <IncidentCard
              incident={item.incident}
              now={now}
              onPress={openIncident}
              onAcknowledge={onAcknowledge}
              acknowledging={acknowledgingId === item.incident.id}
              connector={item.connector}
            />
          );
      }
    },
    [now, openIncident, onAcknowledge, acknowledgingId],
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.bg }]}>
      <FlashList
        data={isLoading ? [] : rows}
        keyExtractor={(row) => row.key}
        getItemType={(row) => row.type}
        renderItem={renderItem}
        extraData={[now, acknowledgingId]}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={
          <View style={styles.header}>
            <ScreenHeader title="Incidents" subtitle={isLoading ? 'Loading' : subtitle(active)} />
            <FilterChips
              options={filterOptions}
              value={severity}
              onChange={setSeverity}
              accessibilityLabel="Filter by severity"
            />
          </View>
        }
        ListEmptyComponent={isLoading ? <SkeletonList count={3} /> : null}
        contentInsetAdjustmentBehavior={insets.contentInsetAdjustmentBehavior}
        contentContainerStyle={{
          paddingTop: insets.paddingTop,
          paddingBottom: insets.paddingBottom,
          paddingHorizontal: spacing.lg,
        }}
      />
    </View>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { gap: spacing.lg, paddingBottom: spacing.sm },
  section: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  separator: { height: spacing.md },
});
