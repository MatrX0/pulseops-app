import { createContext, use, useMemo, useState, type ReactNode } from 'react';
import type { CheckCategory, IncidentStatus, MonitorStatus, Severity } from '@pulseops/shared';
import { palettes, withAlpha, type Palette, type SchemeName } from './tokens';

export type Tone = 'up' | 'degraded' | 'down' | 'paused' | 'accent' | 'neutral';

export interface Theme {
  scheme: SchemeName;
  colors: Palette;
  /** Foreground ink for a semantic tone. */
  tone: (tone: Tone) => string;
  /** 14% tinted background for badges / rails. */
  tint: (tone: Tone) => string;
}

interface ThemeContextValue {
  theme: Theme;
  setScheme: (scheme: SchemeName) => void;
  toggleScheme: () => void;
}

function buildTheme(scheme: SchemeName): Theme {
  const colors = palettes[scheme];
  const tone = (t: Tone): string => {
    switch (t) {
      case 'up':
        return colors.up;
      case 'degraded':
        return colors.degraded;
      case 'down':
        return colors.down;
      case 'paused':
        return colors.paused;
      case 'accent':
        return colors.accent;
      case 'neutral':
        return colors.textMuted;
    }
  };
  const tintAlpha = scheme === 'dark' ? 0.14 : 0.1;
  return {
    scheme,
    colors,
    tone,
    tint: (t) => (t === 'neutral' ? colors.surfaceRaised : withAlpha(tone(t), tintAlpha)),
  };
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  children,
  initialScheme = 'dark',
}: {
  children: ReactNode;
  initialScheme?: SchemeName;
}) {
  const [scheme, setScheme] = useState<SchemeName>(initialScheme);
  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: buildTheme(scheme),
      setScheme,
      toggleScheme: () => setScheme((s) => (s === 'dark' ? 'light' : 'dark')),
    }),
    [scheme],
  );
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

function useThemeContext(): ThemeContextValue {
  const ctx = use(ThemeContext);
  if (ctx === null) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}

export function useTheme(): Theme {
  return useThemeContext().theme;
}

export function useThemeControls(): Pick<ThemeContextValue, 'setScheme' | 'toggleScheme'> & {
  scheme: SchemeName;
} {
  const { theme, setScheme, toggleScheme } = useThemeContext();
  return { scheme: theme.scheme, setScheme, toggleScheme };
}

/* ---------------------------- semantic mappings --------------------------- */

export function monitorStatusTone(status: MonitorStatus): Tone {
  switch (status) {
    case 'UP':
      return 'up';
    case 'DEGRADED':
      return 'degraded';
    case 'DOWN':
      return 'down';
    case 'PAUSED':
    case 'UNKNOWN':
      return 'paused';
  }
}

export function severityTone(severity: Severity): Tone {
  return severity === 'CRITICAL' ? 'down' : 'degraded';
}

export function incidentStatusTone(status: IncidentStatus): Tone {
  switch (status) {
    case 'OPEN':
      return 'down';
    case 'ACKNOWLEDGED':
      return 'degraded';
    case 'RESOLVED':
      return 'up';
  }
}

export function checkCategoryTone(category: CheckCategory): Tone {
  switch (category) {
    case '2xx':
      return 'up';
    case '3xx':
      return 'accent';
    case '4xx':
      return 'degraded';
    case '5xx':
    case 'timeout':
    case 'error':
      return 'down';
  }
}
