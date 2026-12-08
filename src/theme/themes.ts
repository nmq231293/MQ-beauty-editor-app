// Colour themes. Each theme sets accent colours and a heading font;
// backgrounds and surfaces are tinted from the accent in CSS (color-mix).

export type ThemeId = 'rose' | 'girly' | 'cute' | 'ocean' | 'noble' | 'masculine' | 'forest' | 'elite';
export type Mode = 'system' | 'light' | 'dark';
export type DisplayFont = 'sans' | 'serif' | 'round';

interface Accent {
  accent: string;
  accent2: string; // second gradient stop
  onAccent: string; // text on accent
}

export interface Theme {
  id: ThemeId;
  font: DisplayFont;
  light: Accent;
  dark: Accent;
  /** Neutral tint strength for backgrounds (0..1). */
  tint: number;
}

export const THEMES: Theme[] = [
  {
    id: 'rose',
    font: 'sans',
    tint: 1,
    light: { accent: '#e2557f', accent2: '#ff9a7b', onAccent: '#ffffff' },
    dark: { accent: '#ff7aa2', accent2: '#ffb38a', onAccent: '#1c1a22' },
  },
  {
    id: 'girly',
    font: 'sans',
    tint: 1.3,
    light: { accent: '#e94fa0', accent2: '#b57bff', onAccent: '#ffffff' },
    dark: { accent: '#ff7cc0', accent2: '#c9a2ff', onAccent: '#1f1020' },
  },
  {
    id: 'cute',
    font: 'round',
    tint: 1.5,
    light: { accent: '#ff7a9c', accent2: '#ffc75f', onAccent: '#ffffff' },
    dark: { accent: '#ff9cb5', accent2: '#ffd98a', onAccent: '#24141a' },
  },
  {
    id: 'ocean',
    font: 'sans',
    tint: 1.2,
    light: { accent: '#0a84c6', accent2: '#16c2b5', onAccent: '#ffffff' },
    dark: { accent: '#4cc3f5', accent2: '#3ee0c6', onAccent: '#06202b' },
  },
  {
    id: 'noble',
    font: 'serif',
    tint: 1,
    light: { accent: '#6b3fb5', accent2: '#c39a3a', onAccent: '#ffffff' },
    dark: { accent: '#b394ff', accent2: '#e0bd62', onAccent: '#1a1226' },
  },
  {
    id: 'masculine',
    font: 'sans',
    tint: 0.7,
    light: { accent: '#2f5d8c', accent2: '#4a7a6b', onAccent: '#ffffff' },
    dark: { accent: '#7fb0e0', accent2: '#8cc0ad', onAccent: '#0e1822' },
  },
  {
    id: 'forest',
    font: 'sans',
    tint: 1.2,
    light: { accent: '#2f7d4f', accent2: '#9aa83a', onAccent: '#ffffff' },
    dark: { accent: '#6fcf8f', accent2: '#c6d46a', onAccent: '#0d1f14' },
  },
  {
    id: 'elite',
    font: 'serif',
    tint: 0.4,
    light: { accent: '#1d1b22', accent2: '#b8892d', onAccent: '#f4e3b8' },
    dark: { accent: '#d9b25a', accent2: '#f3dc9c', onAccent: '#16130c' },
  },
];

export function getTheme(id: string | null | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
