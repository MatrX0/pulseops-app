import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, SplashScreen, Stack, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AlertBanner } from '@/components/alert-banner';
import { RootErrorFallback } from '@/components/error-fallback';
import { PushBridge } from '@/components/push-bridge';
import { DataProvider } from '@/services/data-provider';
import { SessionProvider, useSession } from '@/services/session';
import { ThemeProvider, useTheme } from '@/theme';
import { fontAssets } from '@/theme/fonts';

void SplashScreen.preventAutoHideAsync();

/** Last-resort boundary: anything thrown above the route-level boundaries lands here. */
export const ErrorBoundary = RootErrorFallback;

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const ready = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  return (
    <SafeAreaProvider>
      <ThemeProvider initialScheme="dark">
        <SessionProvider>{ready ? <RootNavigator /> : <Blank />}</SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Blank() {
  const theme = useTheme();
  return <View style={{ flex: 1, backgroundColor: theme.colors.bg }} />;
}

function RootNavigator() {
  const theme = useTheme();
  const { mode, restoring } = useSession();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.bg);
  }, [theme.colors.bg]);

  const navigationTheme = useMemo(() => {
    const base = theme.scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: theme.scheme === 'dark',
      colors: {
        ...base.colors,
        primary: theme.colors.accent,
        background: theme.colors.bg,
        card: theme.colors.surface,
        text: theme.colors.text,
        border: theme.colors.hairline,
        notification: theme.colors.down,
      },
    };
  }, [theme]);

  // Checking a saved token at launch: render nothing rather than flash the login screen.
  if (restoring) return <Blank />;

  const stack = (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colors.bg },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Protected guard={mode !== null}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="monitor/[id]" />
        <Stack.Screen name="incident/[id]" />
      </Stack.Protected>
      <Stack.Protected guard={mode === null}>
        <Stack.Screen name="login" options={{ animation: 'fade' }} />
      </Stack.Protected>
    </Stack>
  );

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      {mode === null ? (
        stack
      ) : (
        // Keyed by mode so signing out tears down the data source and its timers.
        <DataProvider key={mode} mode={mode}>
          {stack}
          <AlertBanner />
          {mode === 'live' ? <PushBridge /> : null}
        </DataProvider>
      )}
    </NavigationThemeProvider>
  );
}
