import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme, type Tone } from '@/theme';
import { haptic } from '@/utils/haptics';
import { Text } from './text';

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** Tints the count when it signals trouble (e.g. Down 2). */
  tone?: Tone;
}

export interface FilterChipsProps<T extends string> {
  options: readonly FilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}

export function FilterChips<T extends string>({ options, value, onChange, accessibilityLabel }: FilterChipsProps<T>) {
  const theme = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const countTone =
          option.tone !== undefined && (option.count ?? 0) > 0 ? theme.tone(option.tone) : undefined;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (!selected) haptic.tap();
              onChange(option.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={option.count === undefined ? option.label : `${option.label}, ${option.count}`}
            style={({ pressed }) => [
              styles.chip,
              {
                borderColor: selected ? theme.colors.accent : theme.colors.hairline,
                backgroundColor: selected
                  ? theme.tint('accent')
                  : pressed
                    ? theme.colors.surfaceRaised
                    : theme.colors.surface,
              },
            ]}
          >
            <Text variant="small" weight={selected ? 'medium' : 'regular'} tone={selected ? 'accent' : 'default'}>
              {option.label}
            </Text>
            {option.count === undefined ? null : (
              <Text mono variant="caption" color={countTone} tone={countTone === undefined ? 'muted' : undefined}>
                {option.count}
              </Text>
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.sm, paddingVertical: spacing.xxs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    borderWidth: hairlineWidth,
    borderRadius: radii.token,
    paddingHorizontal: spacing.md,
    minHeight: 34,
  },
});
