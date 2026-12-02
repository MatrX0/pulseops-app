import { Pressable, StyleSheet, Text as RNText, View } from 'react-native';
import { useRouter, type ErrorBoundaryProps } from 'expo-router';
import { palettes, spacing, useTheme } from '@/theme';
import { ErrorState, ScreenHeader } from './ui';
import { useScreenInsets } from '@/hooks/use-screen-insets';

const describe = (error: Error) =>
  __DEV__ ? `${error.name}: ${error.message}` : 'This screen hit an unexpected error. Your monitors keep running on the server.';

/**
 * Error boundary for routes rendered inside the root providers (tabs, detail
 * screens). Expo Router renders it in place of the crashed route; `retry`
 * re-mounts the route.
 */
export function RouteErrorFallback({ error, retry }: ErrorBoundaryProps) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useScreenInsets();
  return (
    <View style={[styles.root, { backgroundColor: theme.colors.bg, paddingTop: insets.paddingTop }]}>
      <ScreenHeader title="PulseOps" onBack={router.canGoBack() ? () => router.back() : undefined} />
      <ErrorState title="This screen crashed" body={describe(error)} onRetry={retry} />
    </View>
  );
}

/**
 * Last-resort boundary for the root layout. It renders *instead of* the
 * providers (theme, safe area, fonts), so it only uses static tokens and
 * system fonts.
 */
export function RootErrorFallback({ error, retry }: ErrorBoundaryProps) {
  const c = palettes.dark;
  return (
    <View style={[styles.root, styles.center, { backgroundColor: c.bg }]} accessibilityRole="alert">
      <RNText style={[styles.title, { color: c.text }]}>PulseOps hit an unexpected error</RNText>
      <RNText style={[styles.body, { color: c.textMuted }]}>{describe(error)}</RNText>
      <Pressable
        onPress={() => void retry()}
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }]}
      >
        <RNText style={[styles.buttonLabel, { color: c.onAccent }]}>Reload</RNText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: spacing.lg, gap: spacing.lg },
  center: { alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  body: { fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 320 },
  button: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, borderRadius: 8 },
  buttonLabel: { fontSize: 15, fontWeight: '600' },
});
