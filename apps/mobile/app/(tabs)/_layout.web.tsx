import Feather from '@expo/vector-icons/Feather';
import { Tabs } from 'expo-router';
import type { ColorValue } from 'react-native';
import type { IconName } from '@/components/ui';
import { useOpenIncidentCount } from '@/hooks/use-incidents';
import { fonts, useTheme } from '@/theme';

/** Web fallback: a bottom tab bar that matches the native layout's order and labels. */
export default function TabsLayoutWeb() {
  const theme = useTheme();
  const openIncidents = useOpenIncidentCount();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.accent,
        tabBarInactiveTintColor: theme.colors.textMuted,
        tabBarStyle: { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.hairline },
        tabBarLabelStyle: { fontFamily: fonts.sansMedium, fontSize: 11 },
        sceneStyle: { backgroundColor: theme.colors.bg },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Monitors',
          tabBarIcon: ({ color, size }) => <TabIcon name="activity" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="incidents"
        options={{
          title: 'Incidents',
          tabBarBadge: openIncidents === 0 ? undefined : openIncidents,
          tabBarBadgeStyle: { backgroundColor: theme.colors.down, fontFamily: fonts.mono },
          tabBarIcon: ({ color, size }) => <TabIcon name="alert-triangle" color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="console"
        options={{
          title: 'Console',
          tabBarIcon: ({ color, size }) => <TabIcon name="terminal" color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}

function TabIcon({ name, color, size }: { name: IconName; color: ColorValue; size: number }) {
  return <Feather name={name} color={typeof color === 'string' ? color : undefined} size={size - 2} />;
}

/** A crash in this route shows a themed retry screen instead of taking down the app. */
export { RouteErrorFallback as ErrorBoundary } from '@/components/error-fallback';
