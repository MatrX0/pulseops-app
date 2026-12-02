import Feather from '@expo/vector-icons/Feather';
import type { ComponentProps } from 'react';
import { useTheme, type Tone } from '@/theme';

export type IconName = ComponentProps<typeof Feather>['name'];

export function Icon({
  name,
  size = 18,
  tone,
  color,
}: {
  name: IconName;
  size?: number;
  tone?: Tone | 'default' | 'muted' | 'faint';
  color?: string;
}) {
  const theme = useTheme();
  const ink =
    color ??
    (tone === undefined || tone === 'default'
      ? theme.colors.text
      : tone === 'muted'
        ? theme.colors.textMuted
        : tone === 'faint'
          ? theme.colors.textFaint
          : theme.tone(tone));
  return <Feather name={name} size={size} color={ink} />;
}
