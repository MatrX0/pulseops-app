import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { hairlineWidth, radii, spacing, useTheme, type Tone } from '@/theme';
import { Icon, type IconName } from './icon';
import { Text } from './text';

export function EmptyState({
  icon,
  tone = 'neutral',
  title,
  body,
  action,
}: {
  icon: IconName;
  tone?: Tone;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.box, { borderColor: theme.colors.hairline }]}>
      <View style={[styles.icon, { backgroundColor: theme.tint(tone) }]}>
        <Icon name={icon} size={18} tone={tone === 'neutral' ? 'muted' : tone} />
      </View>
      <Text variant="body" weight="medium" style={styles.center}>
        {title}
      </Text>
      <Text variant="small" tone="muted" style={[styles.center, styles.body]}>
        {body}
      </Text>
      {action === undefined ? null : <View style={styles.action}>{action}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    borderWidth: hairlineWidth,
    borderStyle: 'dashed',
    borderRadius: radii.card,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl,
    gap: spacing.sm,
  },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  body: { maxWidth: 300 },
  action: { marginTop: spacing.sm },
});
