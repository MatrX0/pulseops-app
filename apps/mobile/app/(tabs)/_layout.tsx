import { NativeTabs } from 'expo-router/native-tabs';
import { useOpenIncidentCount } from '@/hooks/use-incidents';
import { fonts, useTheme } from '@/theme';

export default function TabsLayout() {
  const theme = useTheme();
  const openIncidents = useOpenIncidentCount();

  return (
    <NativeTabs
      tintColor={theme.colors.accent}
      backgroundColor={theme.colors.surface}
      iconColor={{ default: theme.colors.textMuted, selected: theme.colors.accent }}
      labelStyle={{
        default: { color: theme.colors.textMuted, fontFamily: fonts.sansMedium },
        selected: { color: theme.colors.accent, fontFamily: fonts.sansMedium },
      }}
      indicatorColor={theme.tint('accent')}
      badgeBackgroundColor={theme.colors.down}
      disableTransparentOnScrollEdge
    >
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon sf="waveform.path.ecg" md="monitor_heart" />
        <NativeTabs.Trigger.Label>Monitors</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="incidents">
        <NativeTabs.Trigger.Icon sf="exclamationmark.triangle" md="warning" />
        <NativeTabs.Trigger.Label>Incidents</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={openIncidents === 0}>{String(openIncidents)}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="console">
        <NativeTabs.Trigger.Icon sf="terminal" md="terminal" />
        <NativeTabs.Trigger.Label>Console</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

/** A crash in this route shows a themed retry screen instead of taking down the app. */
export { RouteErrorFallback as ErrorBoundary } from '@/components/error-fallback';
