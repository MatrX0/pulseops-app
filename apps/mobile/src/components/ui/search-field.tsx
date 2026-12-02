import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { fonts, hairlineWidth, radii, spacing, typeScale, useTheme } from '@/theme';
import { Icon } from './icon';

export function SearchField({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.field, { backgroundColor: theme.colors.surface, borderColor: theme.colors.hairline }]}>
      <Icon name="search" size={16} tone="faint" />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.textFaint}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="never"
        style={[styles.input, { color: theme.colors.text }]}
      />
      {value.length > 0 ? (
        <Pressable
          onPress={() => onChangeText('')}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
        >
          <Icon name="x-circle" size={16} tone="faint" />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    minHeight: 42,
  },
  input: {
    flex: 1,
    fontFamily: fonts.sans,
    fontSize: typeScale.body.fontSize,
    paddingVertical: spacing.sm,
  },
});
