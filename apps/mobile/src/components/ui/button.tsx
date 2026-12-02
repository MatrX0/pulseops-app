import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme } from '@/theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityHint?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading = false,
  disabled = false,
  fullWidth = false,
  accessibilityHint,
}: ButtonProps) {
  const theme = useTheme();
  const { colors } = theme;
  const inactive = disabled || loading;

  const look: Record<ButtonVariant, { bg: string; pressed: string; border: string; ink: string }> = {
    primary: { bg: colors.accent, pressed: colors.accent, border: colors.accent, ink: colors.onAccent },
    secondary: { bg: colors.surface, pressed: colors.surfaceRaised, border: colors.hairlineStrong, ink: colors.text },
    danger: { bg: theme.tint('down'), pressed: theme.tint('down'), border: colors.down, ink: colors.down },
    ghost: { bg: 'transparent', pressed: colors.surfaceRaised, border: 'transparent', ink: colors.accent },
  };
  const v = look[variant];

  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }): ViewStyle[] => [
        styles.base,
        size === 'sm' ? styles.sm : styles.md,
        fullWidth ? styles.full : styles.auto,
        {
          backgroundColor: pressed ? v.pressed : v.bg,
          borderColor: v.border,
          opacity: disabled ? 0.45 : pressed && variant === 'primary' ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.inner}>
        {loading ? (
          <ActivityIndicator size="small" color={v.ink} />
        ) : icon === undefined ? null : (
          <Icon name={icon} size={size === 'sm' ? 14 : 16} color={v.ink} />
        )}
        <Text variant={size === 'sm' ? 'small' : 'body'} weight="medium" color={v.ink}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    justifyContent: 'center',
  },
  md: { minHeight: 46, paddingHorizontal: spacing.lg },
  sm: { minHeight: 34, paddingHorizontal: spacing.md },
  full: { alignSelf: 'stretch' },
  auto: { alignSelf: 'flex-start' },
  inner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
});
