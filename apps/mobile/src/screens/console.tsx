import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import type { WebhookEvent } from '@pulseops/shared';
import { WebhookRow } from '@/components/webhook-row';
import {
  Button,
  Card,
  EmptyState,
  FilterChips,
  MonitorStatusBadge,
  ScreenHeader,
  SearchField,
  SegmentedControl,
  SettingRow,
  SkeletonList,
  StatusBadge,
  Text,
  ThemedSwitch,
  type FilterOption,
} from '@/components/ui';
import { useConnection } from '@/hooks/use-connection';
import { usePushStatus } from '@/hooks/use-push-status';
import { describePushStatus } from '@/services/push/routing';
import { useScreenInsets } from '@/hooks/use-screen-insets';
import { useDataMode, useOutageSimulator } from '@/hooks/use-simulator';
import { useWebhookLogs, type WebhookFilter } from '@/hooks/use-webhook-logs';
import { useSession } from '@/services/session';
import { spacing, useTheme, useThemeControls } from '@/theme';
import { haptic } from '@/utils/haptics';

type Pane = 'webhooks' | 'settings';
const PANES = [
  { value: 'webhooks', label: 'Webhook log' },
  { value: 'settings', label: 'Settings' },
] as const;

const DEFAULT_TARGET = '3b1f6c2e-9d4a-4e7b-8c1d-2a5f0e9b7c01';

export function ConsoleScreen() {
  const theme = useTheme();
  const insets = useScreenInsets();
  const [pane, setPane] = useState<Pane>('webhooks');

  const header = (
    <View style={styles.header}>
      <ScreenHeader title="Console" subtitle="Inbound webhooks and app settings" />
      <SegmentedControl options={PANES} value={pane} onChange={setPane} accessibilityLabel="Console section" />
    </View>
  );

  const containerStyle = {
    paddingTop: insets.paddingTop,
    paddingBottom: insets.paddingBottom,
    paddingHorizontal: spacing.lg,
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.bg }]}>
      {pane === 'webhooks' ? (
        <WebhookPane header={header} containerStyle={containerStyle} insetBehavior={insets.contentInsetAdjustmentBehavior} />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior={insets.contentInsetAdjustmentBehavior}
          contentContainerStyle={[containerStyle, styles.settings]}
        >
          {header}
          <SettingsPane />
        </ScrollView>
      )}
    </View>
  );
}

/* -------------------------------------------------------------------------- */

function WebhookPane({
  header,
  containerStyle,
  insetBehavior,
}: {
  header: ReactElement;
  containerStyle: { paddingTop: number; paddingBottom: number; paddingHorizontal: number };
  insetBehavior: 'automatic' | 'never';
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<WebhookFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { isLoading, events, counts, now } = useWebhookLogs({ query, filter });

  const options = useMemo<FilterOption<WebhookFilter>[]>(
    () => [
      { value: 'all', label: 'All', count: counts.all },
      { value: 'ok', label: 'OK', count: counts.ok },
      { value: 'warn', label: 'Warn', count: counts.warn, tone: 'degraded' },
      { value: 'fail', label: 'Fail', count: counts.fail, tone: 'down' },
      { value: 'rejected', label: 'Rejected', count: counts.rejected, tone: 'down' },
    ],
    [counts],
  );

  const toggle = useCallback((id: string) => {
    haptic.tap();
    setExpandedId((current) => (current === id ? null : id));
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: WebhookEvent }) => (
      <WebhookRow event={item} now={now} expanded={expandedId === item.id} onToggle={toggle} />
    ),
    [now, expandedId, toggle],
  );

  return (
    <FlashList
      data={isLoading ? [] : events}
      keyExtractor={(e) => e.id}
      renderItem={renderItem}
      extraData={[now, expandedId]}
      ItemSeparatorComponent={Separator}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentInsetAdjustmentBehavior={insetBehavior}
      contentContainerStyle={containerStyle}
      ListHeaderComponent={
        <View style={styles.paneHeader}>
          {header}
          <EndpointHint />
          <SearchField value={query} onChangeText={setQuery} placeholder="Search events, monitors or payloads" />
          <FilterChips options={options} value={filter} onChange={setFilter} accessibilityLabel="Filter webhooks" />
        </View>
      }
      ListEmptyComponent={
        isLoading ? (
          <SkeletonList count={4} />
        ) : (
          <EmptyState
            icon="inbox"
            title="No matching events"
            body="Events your CI, cron jobs and services send to PulseOps show up here."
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
    />
  );
}

function EndpointHint() {
  return (
    <Card style={styles.hint}>
      <Text variant="small" tone="muted">
        Send events to each monitor&apos;s endpoint, signed with its secret (HMAC-SHA256). Unsigned requests are rejected with 401.
      </Text>
      <Text mono variant="small" selectable>
        POST /api/v1/webhooks/:monitorId
      </Text>
      <Text mono variant="caption" tone="muted" selectable>
        X-PulseOps-Signature: sha256=…
      </Text>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */

function SettingsPane() {
  const { scheme, setScheme } = useThemeControls();
  const { signOut, user } = useSession();
  const { connection } = useConnection();
  const mode = useDataMode();
  const simulator = useOutageSimulator();
  const [pickedTarget, setPickedTarget] = useState(DEFAULT_TARGET);

  const targetId = simulator.targetId ?? pickedTarget;
  const target = simulator.candidates.find((c) => c.id === targetId);
  const active = simulator.targetId !== null;

  const targetOptions = useMemo<FilterOption<string>[]>(
    () => simulator.candidates.map((c) => ({ value: c.id, label: c.name })),
    [simulator.candidates],
  );

  const toggleOutage = (on: boolean) => {
    if (on) haptic.warning();
    else haptic.success();
    simulator.setTarget(on ? targetId : null);
  };

  const pickTarget = (id: string) => {
    setPickedTarget(id);
    if (active) simulator.setTarget(id);
  };

  return (
    <View style={styles.settingsBody}>
      {simulator.isAvailable ? (
        <Card style={styles.group}>
          <Text variant="body" weight="semibold" accessibilityRole="header">
            Outage simulator
          </Text>
          <Text variant="small" tone="muted">
            Forces one monitor to fail every check. It turns DEGRADED on the first failure and opens a critical incident
            once it reaches its failure threshold. Turn it off to watch it recover.
          </Text>
          <FilterChips
            options={targetOptions}
            value={targetId}
            onChange={pickTarget}
            accessibilityLabel="Monitor to take down"
          />
          <SettingRow
            title="Simulate outage"
            description={
              target === undefined
                ? undefined
                : `${target.name} alerts after ${target.failureThreshold} failed checks`
            }
            accessory={
              <ThemedSwitch
                value={active}
                onValueChange={toggleOutage}
                tone="down"
                accessibilityLabel="Simulate outage"
              />
            }
            last={target === undefined}
          />
          {target === undefined ? null : (
            <View style={styles.live} accessibilityLiveRegion="polite">
              <Text variant="small" tone="muted">
                {target.name} is now
              </Text>
              <MonitorStatusBadge status={target.status} />
            </View>
          )}
        </Card>
      ) : null}

      <Card style={styles.group}>
        <Text variant="body" weight="semibold" accessibilityRole="header">
          Appearance
        </Text>
        <SettingRow
          title="Dark mode"
          description="Matte dark surfaces, easier on the eyes during night shifts."
          accessory={
            <ThemedSwitch
              value={scheme === 'dark'}
              onValueChange={(on) => setScheme(on ? 'dark' : 'light')}
              accessibilityLabel="Dark mode"
            />
          }
          last
        />
      </Card>

      <Card style={styles.group}>
        <Text variant="body" weight="semibold" accessibilityRole="header">
          Alerting
        </Text>
        <PushStatusRow />
        <SettingRow
          title="Alert cooldown"
          description="After a critical push, repeats for the same monitor are held back for this long."
          accessory={
            <Text mono variant="body" tone="muted">
              10m
            </Text>
          }
        />
        <SettingRow
          title="SSL expiry alerts"
          description="Certificates are inspected every 12h. A warning opens at 14 days left and escalates to critical at 3."
          accessory={
            <Text mono variant="body" tone="muted">
              14d / 3d
            </Text>
          }
          last
        />
      </Card>

      <Card style={styles.group}>
        <Text variant="body" weight="semibold" accessibilityRole="header">
          Workspace
        </Text>
        <SettingRow
          title={mode === 'demo' ? 'Demo workspace' : (user?.email ?? 'Signed in')}
          description={
            mode === 'demo'
              ? 'Sample data generated on this device. Nothing is sent to a server.'
              : connection === 'live'
                ? 'Connected. Status changes and incidents arrive in real time.'
                : 'Connecting to live updates…'
          }
          accessory={
            mode === 'demo' ? undefined : (
              <StatusBadge
                size="sm"
                tone={connection === 'live' ? 'up' : 'degraded'}
                label={connection === 'live' ? 'LIVE' : 'SYNCING'}
                dot
              />
            )
          }
          last
        />
        <Button
          label={mode === 'demo' ? 'Exit demo mode' : 'Sign out'}
          icon="log-out"
          variant="secondary"
          fullWidth
          onPress={signOut}
        />
      </Card>

      <Text mono variant="caption" tone="faint" style={styles.version}>
        PulseOps 0.1.0
      </Text>
    </View>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { gap: spacing.lg },
  paneHeader: { gap: spacing.lg, paddingBottom: spacing.md },
  hint: { gap: spacing.xs + 2 },
  settings: { gap: spacing.lg },
  settingsBody: { gap: spacing.lg },
  group: { gap: spacing.sm },
  live: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  version: { textAlign: 'center', marginTop: spacing.sm },
  separator: { height: spacing.sm },
});

function PushStatusRow() {
  const status = usePushStatus();
  const { label, detail } = describePushStatus(status);
  const tone = status.state === 'registered' ? 'up' : status.state === 'idle' || status.state === 'registering' ? 'muted' : 'degraded';
  return (
    <SettingRow
      title="Push notifications"
      description={detail}
      accessory={
        <Text mono variant="body" tone={tone}>
          {label}
        </Text>
      }
    />
  );
}
