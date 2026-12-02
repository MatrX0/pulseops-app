import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme, type Tone } from '@/theme';

export interface CardProps {
  children: ReactNode;
  /** 3px status rail on the leading edge. */
  rail?: Tone;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Card({
  children,
  rail,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  padded = true,
  style,
}: CardProps) {
  const theme = useTheme();
  const frame: ViewStyle = {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.hairline,
  };
  const railView =
    rail === undefined ? null : <View style={[styles.rail, { backgroundColor: theme.tone(rail) }]} />;

  if (onPress === undefined) {
    return (
      <View style={[styles.card, frame, padded && styles.padded, style]}>
        {railView}
        {children}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => [
        styles.card,
        frame,
        padded && styles.padded,
        pressed && { backgroundColor: theme.colors.surfaceRaised },
        style,
      ]}
    >
      {railView}
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radii.card,
    overflow: 'hidden',
  },
  padded: { padding: spacing.lg },
  rail: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
});
