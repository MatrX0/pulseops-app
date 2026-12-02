import { useState, type ComponentRef, type Ref } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { fonts, hairlineWidth, radii, spacing, typeScale, useTheme } from '@/theme';
import { Text } from './text';

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'ref'> {
  label: string;
  error?: string;
  hint?: string;
  mono?: boolean;
  ref?: Ref<ComponentRef<typeof TextInput>>;
}

export function TextField({ label, error, hint, mono = false, onFocus, onBlur, ref, ...rest }: TextFieldProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor =
    error !== undefined ? theme.colors.down : focused ? theme.colors.accent : theme.colors.hairlineStrong;

  return (
    <View style={styles.wrap}>
      <Text variant="small" weight="medium" tone="muted">
        {label}
      </Text>
      <TextInput
        ref={ref}
        {...rest}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        placeholderTextColor={theme.colors.textFaint}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          {
            color: theme.colors.text,
            backgroundColor: theme.colors.bg,
            borderColor,
            fontFamily: mono ? fonts.mono : fonts.sans,
          },
        ]}
      />
      {error !== undefined ? (
        <Text variant="caption" tone="down" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint !== undefined ? (
        <Text variant="caption" tone="faint">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs + 2 },
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    minHeight: 46,
    fontSize: typeScale.body.fontSize,
  },
});
