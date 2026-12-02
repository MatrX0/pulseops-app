import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { spacing, useTheme } from '@/theme';
import { Icon } from './icon';
import { Text } from './text';

export function ScreenHeader({
  title,
  subtitle,
  right,
  onBack,
}: {
  title: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  onBack?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.wrap}>
      {onBack === undefined ? null : (
        <Pressable
          onPress={onBack}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [
            styles.back,
            { borderColor: theme.colors.hairline, backgroundColor: pressed ? theme.colors.surfaceRaised : theme.colors.surface },
          ]}
        >
          <Icon name="chevron-left" size={20} tone="muted" />
        </Pressable>
      )}
      <View style={styles.row}>
        <View style={styles.titles}>
          <Text variant="display" weight="semibold" accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
          {typeof subtitle === 'string' ? (
            <Text variant="small" tone="muted">
              {subtitle}
            </Text>
          ) : (
            subtitle
          )}
        </View>
        {right}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md, paddingTop: spacing.sm },
  back: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md },
  titles: { flex: 1, gap: spacing.xxs },
});
