// Adapted from PlaySync web/src/lib/theme.tsx (owner's repository): OS theme on first visit,
// explicit choices remembered in guarded localStorage, classes on the root element. UI2-01 adds the
// Motion and Calm Field preferences (docs/design/AIROID_DESIGN.md 11.4).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CALM_FIELD_KEY,
  MOTION_KEY,
  THEME_KEY,
  ThemeCtx,
  initialCalmField,
  initialMotion,
  initialTheme,
  osPrefersReducedMotion,
  themeFromName,
  themeToName,
  writeStored,
  type MotionPref,
  type Theme,
  type ThemeName,
} from './themeCore';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(initialTheme);
  const [motion, setMotionState] = useState<MotionPref>(initialMotion);
  const [calmField, setCalmFieldState] = useState<boolean>(initialCalmField);
  const [osReduced, setOsReduced] = useState<boolean>(osPrefersReducedMotion);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setOsReduced(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const reduced = motion === 'reduced' || (motion === 'system' && osReduced);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('light', theme === 'light');
  }, [theme]);
  useEffect(() => {
    document.documentElement.classList.toggle('motion-reduced', reduced);
  }, [reduced]);
  useEffect(() => {
    document.documentElement.classList.toggle('calm-field', calmField);
  }, [calmField]);

  const setTheme = useCallback((t: Theme | ThemeName) => {
    const next = themeFromName(t);
    writeStored(THEME_KEY, next);
    setThemeState(next);
  }, []);
  const toggle = useCallback(() => {
    setThemeState((t) => {
      const next: Theme = t === 'dark' ? 'light' : 'dark';
      writeStored(THEME_KEY, next);
      return next;
    });
  }, []);
  const setMotion = useCallback((m: MotionPref) => {
    writeStored(MOTION_KEY, m);
    setMotionState(m);
  }, []);
  const setCalmField = useCallback((on: boolean) => {
    writeStored(CALM_FIELD_KEY, String(on));
    setCalmFieldState(on);
  }, []);

  const value = useMemo(
    () => ({
      theme,
      themeName: themeToName(theme),
      toggle,
      setTheme,
      motion,
      setMotion,
      reduced,
      calmField,
      setCalmField,
    }),
    [theme, toggle, setTheme, motion, setMotion, reduced, calmField, setCalmField],
  );
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}
