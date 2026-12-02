import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '@/theme';

/**
 * Scroll container insets. On iOS the system adjusts scroll views for the
 * status bar and the native tab bar (`contentInsetAdjustmentBehavior`), so we
 * only pad manually on Android and web.
 */
export function useScreenInsets() {
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === 'ios';
  return {
    contentInsetAdjustmentBehavior: ios ? ('automatic' as const) : ('never' as const),
    paddingTop: ios ? spacing.sm : insets.top + spacing.sm,
    paddingBottom: (ios ? 0 : insets.bottom) + spacing.xxxl,
  };
}
