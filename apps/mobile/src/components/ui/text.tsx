import { Text as RNText, type TextProps as RNTextProps, type TextStyle } from 'react-native';
import { fonts, tabularNums, typeScale, useTheme, type Tone, type TypeVariant } from '@/theme';

export type TextTone = 'default' | 'muted' | 'faint' | Tone;
export type TextWeight = 'regular' | 'medium' | 'semibold';

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  tone?: TextTone;
  /** Monospace face — reserved for telemetry: URLs, codes, latency, timestamps, JSON. */
  mono?: boolean;
  weight?: TextWeight;
  color?: string;
}

function fontFamily(mono: boolean, weight: TextWeight): string {
  if (mono) return weight === 'regular' ? fonts.mono : fonts.monoMedium;
  switch (weight) {
    case 'regular':
      return fonts.sans;
    case 'medium':
      return fonts.sansMedium;
    case 'semibold':
      return fonts.sansSemiBold;
  }
}

export function Text({
  variant = 'body',
  tone = 'default',
  mono = false,
  weight = 'regular',
  color,
  style,
  ...rest
}: TextProps) {
  const theme = useTheme();
  const ink =
    color ??
    (tone === 'default'
      ? theme.colors.text
      : tone === 'muted'
        ? theme.colors.textMuted
        : tone === 'faint'
          ? theme.colors.textFaint
          : theme.tone(tone));

  const base: TextStyle = {
    ...typeScale[variant],
    fontFamily: fontFamily(mono, weight),
    color: ink,
    ...(mono ? tabularNums : null),
    // Mono runs a touch wide at the same size; pull it in slightly.
    ...(mono ? { fontSize: typeScale[variant].fontSize - 1 } : null),
  };

  return <RNText {...rest} style={[base, style]} />;
}
