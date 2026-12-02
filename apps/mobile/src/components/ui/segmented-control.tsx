import { Pressable, StyleSheet, View } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme } from '@/theme';
import { haptic } from '@/utils/haptics';
import { Text } from './text';

export interface SegmentedControlProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
  /** Monospace labels for data toggles like `24h` / `7d`. */
  mono?: boolean;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  mono = false,
}: SegmentedControlProps<T>) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, { backgroundColor: theme.colors.bg, borderColor: theme.colors.hairline }]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              if (!selected) haptic.tap();
              onChange(option.value);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={[
              styles.segment,
              selected && {
                backgroundColor: theme.colors.surfaceRaised,
                borderColor: theme.colors.hairlineStrong,
              },
            ]}
          >
            <Text
              mono={mono}
              variant="small"
              weight={selected ? 'medium' : 'regular'}
              tone={selected ? 'default' : 'muted'}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radii.card - 3,
    borderWidth: hairlineWidth,
    borderColor: 'transparent',
  },
});
