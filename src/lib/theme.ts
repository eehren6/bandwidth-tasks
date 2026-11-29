import { argbFromHex, hexFromArgb, themeFromSourceColor } from '@material/material-color-utilities';
import { ThemeSettings } from '../types/models';

export interface SeedColorPreset {
  name: string;
  hex: string;
}

export const MATERIAL_YOU_PRESETS: SeedColorPreset[] = [
  { name: 'Google Blue', hex: '#1a73e8' },
  { name: 'Sage Teal', hex: '#006a6a' },
  { name: 'Forest', hex: '#1e6e3e' },
  { name: 'Iris', hex: '#6750a4' },
  { name: 'Terracotta', hex: '#b3472a' },
  { name: 'Berry', hex: '#9c3b65' },
  { name: 'Ochre', hex: '#8d6000' },
  { name: 'Indigo', hex: '#3b5ba9' },
];

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  seedColor: '#1a73e8',
  mode: 'system',
  density: 'comfortable',
};

export function resolveIsDark(mode: ThemeSettings['mode']): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

/**
 * Computes official Material 3 HCT color tokens using @material/material-color-utilities
 * and injects them as CSS custom properties onto :root.
 */
export function applyMaterialYouTheme(settings: ThemeSettings): void {
  if (typeof document === 'undefined') return;
  const isDark = resolveIsDark(settings.mode);
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(settings.seedColor) ? settings.seedColor : '#1a73e8';
  const theme = themeFromSourceColor(argbFromHex(safeHex));
  const scheme = isDark ? theme.schemes.dark : theme.schemes.light;
  const n = theme.palettes.neutral;
  const nv = theme.palettes.neutralVariant;

  const tokens: Record<string, string> = {
    '--md-primary': hexFromArgb(scheme.primary),
    '--md-on-primary': hexFromArgb(scheme.onPrimary),
    '--md-primary-container': hexFromArgb(scheme.primaryContainer),
    '--md-on-primary-container': hexFromArgb(scheme.onPrimaryContainer),

    '--md-secondary': hexFromArgb(scheme.secondary),
    '--md-on-secondary': hexFromArgb(scheme.onSecondary),
    '--md-secondary-container': hexFromArgb(scheme.secondaryContainer),
    '--md-on-secondary-container': hexFromArgb(scheme.onSecondaryContainer),

    '--md-tertiary': hexFromArgb(scheme.tertiary),
    '--md-on-tertiary': hexFromArgb(scheme.onTertiary),
    '--md-tertiary-container': hexFromArgb(scheme.tertiaryContainer),
    '--md-on-tertiary-container': hexFromArgb(scheme.onTertiaryContainer),

    '--md-error': hexFromArgb(scheme.error),
    '--md-on-error': hexFromArgb(scheme.onError),
    '--md-error-container': hexFromArgb(scheme.errorContainer),
    '--md-on-error-container': hexFromArgb(scheme.onErrorContainer),

    // Material 3 tonal surface ladder
    '--md-surface': hexFromArgb(n.tone(isDark ? 6 : 99)),
    '--md-surface-dim': hexFromArgb(n.tone(isDark ? 6 : 87)),
    '--md-surface-container-lowest': hexFromArgb(n.tone(isDark ? 4 : 100)),
    '--md-surface-container-low': hexFromArgb(n.tone(isDark ? 10 : 96)),
    '--md-surface-container': hexFromArgb(n.tone(isDark ? 12 : 94)),
    '--md-surface-container-high': hexFromArgb(n.tone(isDark ? 17 : 92)),
    '--md-surface-container-highest': hexFromArgb(n.tone(isDark ? 22 : 90)),

    '--md-on-surface': hexFromArgb(n.tone(isDark ? 90 : 10)),
    '--md-on-surface-variant': hexFromArgb(nv.tone(isDark ? 80 : 30)),
    '--md-outline': hexFromArgb(nv.tone(isDark ? 60 : 50)),
    '--md-outline-variant': hexFromArgb(nv.tone(isDark ? 30 : 80)),

    // Semantic warning (amber) & success (calm green) harmonized for light/dark
    '--md-warning': isDark ? '#fbbc04' : '#b06000',
    '--md-warning-container': isDark ? '#4a2c00' : '#fef0cd',
    '--md-on-warning-container': isDark ? '#ffdea6' : '#3d2200',
    '--md-success': isDark ? '#81c995' : '#137333',
    '--md-success-container': isDark ? '#0d3b1e' : '#ceead6',
    '--md-on-success-container': isDark ? '#c4eed0' : '#072e14',
  };

  const root = document.documentElement;
  for (const [key, value] of Object.entries(tokens)) {
    root.style.setProperty(key, value);
  }
  root.dataset.themeMode = isDark ? 'dark' : 'light';
  root.dataset.density = settings.density;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', tokens['--md-surface-container-low']);
  }
}
