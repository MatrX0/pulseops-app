import { StyleSheet, View } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme, type Tone } from '@/theme';
import { SkeletonBlock } from './skeleton';
import { Text } from './text';

export interface MetricCardProps {
  label: string;
  value: string;
  /** Colours the value when the number itself is the alert (e.g. open incidents > 0). */
  tone?: Tone;
  hint?: string;
  loading?: boolean;
}

export function MetricCard({ label, value, tone, hint, loading = false }: MetricCardProps) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${loading ? 'loading' : value}`}
      style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.hairline }]}
    >
      {loading ? (
        <SkeletonBlock width="70%" height={26} />
      ) : (
        <Text
          mono
          weight="medium"
          variant="heading"
          numberOfLines={1}
          adjustsFontSizeToFit
          color={tone === undefined ? undefined : theme.tone(tone)}
        >
          {value}
        </Text>
      )}
      <Text variant="small" tone="muted" numberOfLines={2}>
        {label}
      </Text>
      {hint === undefined ? null : (
        <Text variant="caption" tone="faint" numberOfLines={1}>
          {hint}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    minWidth: 0,
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.xxs,
  },
});
