import { Platform, type TextStyle } from 'react-native';

export type SchemeName = 'dark' | 'light';

export interface Palette {
  bg: string;
  surface: string;
  surfaceRaised: string;
  hairline: string;
  hairlineStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  onAccent: string;
  up: string;
  degraded: string;
  down: string;
  paused: string;
  overlay: string;
  /** JSON syntax inks — used only inside CodeBlock. */
  codeKey: string;
  codeString: string;
  codeLiteral: string;
}

/** Matte obsidian NOC palette — the default. */
const dark: Palette = {
  bg: '#0D1014',
  surface: '#141920',
  surfaceRaised: '#1B212A',
  hairline: '#262D38',
  hairlineStrong: '#343C49',
  text: '#E6E9EE',
  textMuted: '#8B94A3',
  textFaint: '#5D6675',
  accent: '#4FD1E8',
  onAccent: '#06222A',
  up: '#34D399',
  degraded: '#F5B83D',
  down: '#F0475C',
  paused: '#6B7689',
  overlay: 'rgba(3, 5, 8, 0.66)',
  codeKey: '#4FD1E8',
  codeString: '#C9D1DC',
  codeLiteral: '#B9A6F7',
};

/** Daylight variant: same semantics, darker status inks for contrast on white. */
const light: Palette = {
  bg: '#F5F6F8',
  surface: '#FFFFFF',
  surfaceRaised: '#EEF0F3',
  hairline: '#DCE0E6',
  hairlineStrong: '#C6CCD5',
  text: '#10151B',
  textMuted: '#5A6371',
  textFaint: '#8A93A1',
  accent: '#0A86A3',
  onAccent: '#FFFFFF',
  up: '#0F9F6E',
  degraded: '#B7791F',
  down: '#D92D45',
  paused: '#7A8494',
  overlay: 'rgba(16, 21, 27, 0.36)',
  codeKey: '#0A7A95',
  codeString: '#10151B',
  codeLiteral: '#6A4BD6',
};

export const palettes: Record<SchemeName, Palette> = { dark, light };

/** Appends an alpha channel to a #RRGGBB colour. */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${a}`;
}

/** 4pt grid. */
export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/** Radius encodes hierarchy: small tokens < cards < sheets. */
export const radii = {
  token: 4,
  card: 8,
  sheet: 16,
  pill: 999,
} as const;

export const hairlineWidth = 1;

export const fonts = {
  sans: 'IBMPlexSans_400Regular',
  sansMedium: 'IBMPlexSans_500Medium',
  sansSemiBold: 'IBMPlexSans_600SemiBold',
  mono: 'IBMPlexMono_400Regular',
  monoMedium: 'IBMPlexMono_500Medium',
} as const;

/** Modular scale (≈1.2): 12 / 13 / 15 / 18 / 22 / 28. */
export const typeScale = {
  caption: { fontSize: 12, lineHeight: 16 },
  small: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 15, lineHeight: 21 },
  title: { fontSize: 18, lineHeight: 24 },
  heading: { fontSize: 22, lineHeight: 28 },
  display: { fontSize: 28, lineHeight: 34 },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof typeScale;

export const tabularNums: TextStyle =
  Platform.OS === 'web' ? {} : { fontVariant: ['tabular-nums'] };
