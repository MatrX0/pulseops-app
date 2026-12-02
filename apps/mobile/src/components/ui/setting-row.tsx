import type { ReactNode } from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import { spacing, useTheme, type Tone } from '@/theme';
import { Text } from './text';

export function SettingRow({
  title,
  description,
  accessory,
  last = false,
}: {
  title: string;
  description?: string;
  accessory?: ReactNode;
  last?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.row,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.hairline },
      ]}
    >
      <View style={styles.text}>
        <Text variant="body">{title}</Text>
        {description === undefined ? null : (
          <Text variant="small" tone="muted">
            {description}
          </Text>
        )}
      </View>
      {accessory}
    </View>
  );
}

export function ThemedSwitch({
  value,
  onValueChange,
  tone = 'accent',
  accessibilityLabel,
  disabled,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  tone?: Tone;
  accessibilityLabel: string;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      trackColor={{ false: theme.colors.hairlineStrong, true: theme.tone(tone) }}
      thumbColor={theme.scheme === 'dark' ? theme.colors.text : '#FFFFFF'}
      ios_backgroundColor={theme.colors.hairlineStrong}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  text: { flex: 1, gap: spacing.xxs },
});
