import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getTheme, type Mode, type Theme, type ThemeId } from './themes';

const THEME_KEY = 'be.theme';
const MODE_KEY = 'be.mode';

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, v: string): void {
  try { localStorage.setItem(key, v); } catch { /* private mode */ }
}

const darkQuery = () => matchMedia('(prefers-color-scheme: dark)');

/** Write theme variables onto <html>. Also called before React renders to avoid a flash. */
export function applyTheme(theme: Theme, mode: Mode): 'light' | 'dark' {
  const resolved = mode === 'system' ? (darkQuery().matches ? 'dark' : 'light') : mode;
  const a = theme[resolved];
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.mode = resolved;
  root.dataset.font = theme.font;
  root.style.setProperty('--accent', a.accent);
  root.style.setProperty('--accent-2', a.accent2);
  root.style.setProperty('--accent-text', a.onAccent);
  root.style.setProperty('--tint', String(theme.tint));
  root.style.colorScheme = resolved;
  // Safari chrome colour (status bar is translucent in the home-screen app).
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#0f0d13' : '#f8f7fa');
  return resolved;
}

export function initTheme(): void {
  applyTheme(getTheme(read(THEME_KEY)), (read(MODE_KEY) as Mode) ?? 'system');
}

interface ThemeValue {
  theme: Theme;
  mode: Mode;
  resolved: 'light' | 'dark';
  setTheme: (id: ThemeId) => void;
  setMode: (m: Mode) => void;
  toggleDark: () => void;
}

const Ctx = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => getTheme(read(THEME_KEY)));
  const [mode, setModeState] = useState<Mode>(() => {
    const m = read(MODE_KEY);
    return m === 'light' || m === 'dark' ? m : 'system';
  });
  const [systemDark, setSystemDark] = useState(() => darkQuery().matches);
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const q = darkQuery();
    const on = () => setSystemDark(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    setResolved(applyTheme(theme, mode));
  }, [theme, mode, systemDark]);

  const setTheme = useCallback((id: ThemeId) => {
    setThemeState(getTheme(id));
    write(THEME_KEY, id);
  }, []);
  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    write(MODE_KEY, m);
  }, []);
  const toggleDark = useCallback(() => setMode(resolved === 'dark' ? 'light' : 'dark'), [resolved, setMode]);

  const value = useMemo(
    () => ({ theme, mode, resolved, setTheme, setMode, toggleDark }),
    [theme, mode, resolved, setTheme, setMode, toggleDark],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme must be used inside ThemeProvider');
  return v;
}
