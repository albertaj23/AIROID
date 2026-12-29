// Theme and motion preferences shared by ThemeProvider (theme.tsx) and its consumers. Adapted from
// PlaySync web/src/lib/theme.tsx (owner's repository).
import { createContext, useContext } from 'react';

/** Class names on <html> and the stored values: kept as they were so saved choices still work. */
export type Theme = 'light' | 'dark';
/** User-facing names (Night = dark, Daylight = light). */
export type ThemeName = 'night' | 'daylight';
export const THEME_KEY = 'nexus-theme';
export const MOTION_KEY = 'nexus-motion';
export const CALM_FIELD_KEY = 'nexus-calm-field';

export type MotionPref = 'system' | 'full' | 'reduced';

export const themeFromName = (name: ThemeName | Theme): Theme =>
  name === 'night' || name === 'dark' ? 'dark' : 'light';
export const themeToName = (theme: Theme): ThemeName => (theme === 'dark' ? 'night' : 'daylight');

export interface ThemeValue {
  theme: Theme;
  /** The same theme under its user-facing name. */
  themeName: ThemeName;
  toggle: () => void;
  /** Set the theme explicitly; accepts the user-facing or the class name. */
  setTheme: (t: Theme | ThemeName) => void;
  motion: MotionPref;
  setMotion: (m: MotionPref) => void;
  /** True when motion is off: preference 'reduced', or 'system' with the OS asking for less. */
  reduced: boolean;
  calmField: boolean;
  setCalmField: (on: boolean) => void;
}

export const ThemeCtx = createContext<ThemeValue>({
  theme: 'dark',
  themeName: 'night',
  toggle: () => undefined,
  setTheme: () => undefined,
  motion: 'system',
  setMotion: () => undefined,
  reduced: false,
  calmField: false,
  setCalmField: () => undefined,
});

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; /* storage blocked */
  }
}

export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

/** matchMedia is missing in some environments and may throw: treat that as "no match". */
function mediaMatches(query: string): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

/** The saved choice if there is one (storage may be blocked), otherwise the OS preference. */
export function initialTheme(): Theme {
  const saved = readStored(THEME_KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  if (saved === 'daylight' || saved === 'night') return themeFromName(saved);
  // Night is the default; Daylight only when the OS asks for light.
  // Night is the fallback when the OS can't be asked; a browser that answers "not dark" means light.
  try {
    if (typeof window.matchMedia === 'function')
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    /* matchMedia unavailable: use the default */
  }
  return 'dark';
}

export function initialMotion(): MotionPref {
  const saved = readStored(MOTION_KEY);
  return saved === 'full' || saved === 'reduced' || saved === 'system' ? saved : 'system';
}

export function initialCalmField(): boolean {
  return readStored(CALM_FIELD_KEY) === 'true';
}

export function osPrefersReducedMotion(): boolean {
  return mediaMatches('(prefers-reduced-motion: reduce)');
}

export const useTheme = (): ThemeValue => useContext(ThemeCtx);

export interface MotionPreference {
  motion: MotionPref;
  setMotion: (m: MotionPref) => void;
  reduced: boolean;
  calmField: boolean;
  setCalmField: (on: boolean) => void;
}

export function useMotionPreference(): MotionPreference {
  const { motion, setMotion, reduced, calmField, setCalmField } = useContext(ThemeCtx);
  return { motion, setMotion, reduced, calmField, setCalmField };
}
