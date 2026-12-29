// Motion and Calm Field preferences, and the Night/Daylight names (UI2-01).
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../src/lib/theme';
import {
  CALM_FIELD_KEY,
  MOTION_KEY,
  THEME_KEY,
  initialCalmField,
  initialMotion,
  initialTheme,
  useMotionPreference,
  useTheme,
} from '../../src/lib/themeCore';

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(ThemeProvider, null, children);
const html = () => document.documentElement;

function osMedia(matching: string[]) {
  window.matchMedia = ((q: string) => ({
    matches: matching.some((m) => q.includes(m)),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof window.matchMedia;
}

const realMatchMedia = window.matchMedia;
beforeEach(() => {
  window.localStorage.clear();
  html().className = '';
  osMedia([]);
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
  vi.restoreAllMocks();
});

function blockStorage() {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
}

describe('motion preference', () => {
  it('[UI2-01] defaults to system with no classes, and follows the OS reduced-motion setting', () => {
    const { result } = renderHook(() => useMotionPreference(), { wrapper });
    expect(result.current.motion).toBe('system');
    expect(result.current.reduced).toBe(false);
    expect(html()).not.toHaveClass('motion-reduced');
  });

  it('[UI2-01] system + OS reduced puts motion-reduced on <html>; full overrides it', () => {
    osMedia(['prefers-reduced-motion']);
    const { result } = renderHook(() => useMotionPreference(), { wrapper });
    expect(result.current.reduced).toBe(true);
    expect(html()).toHaveClass('motion-reduced');
    act(() => result.current.setMotion('full'));
    expect(result.current.reduced).toBe(false);
    expect(html()).not.toHaveClass('motion-reduced');
  });

  it('[UI2-01] reduced is persisted, sets the class, and is restored on the next visit', () => {
    const first = renderHook(() => useMotionPreference(), { wrapper });
    act(() => first.result.current.setMotion('reduced'));
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('reduced');
    expect(html()).toHaveClass('motion-reduced');
    first.unmount();
    html().className = '';
    const second = renderHook(() => useMotionPreference(), { wrapper });
    expect(second.result.current.motion).toBe('reduced');
    expect(html()).toHaveClass('motion-reduced');
  });

  it('[UI2-01] ignores an invalid stored value', () => {
    window.localStorage.setItem(MOTION_KEY, 'warp');
    expect(initialMotion()).toBe('system');
  });

  it('[UI2-01] falls back to system when storage is blocked, and the choice still works for the page', () => {
    blockStorage();
    expect(initialMotion()).toBe('system');
    const { result } = renderHook(() => useMotionPreference(), { wrapper });
    act(() => result.current.setMotion('reduced'));
    expect(result.current.motion).toBe('reduced');
    expect(html()).toHaveClass('motion-reduced');
  });
});

describe('calm field preference', () => {
  it('[UI2-01] is off by default, toggles the calm-field class and persists', () => {
    const first = renderHook(() => useMotionPreference(), { wrapper });
    expect(first.result.current.calmField).toBe(false);
    expect(html()).not.toHaveClass('calm-field');
    act(() => first.result.current.setCalmField(true));
    expect(html()).toHaveClass('calm-field');
    expect(window.localStorage.getItem(CALM_FIELD_KEY)).toBe('true');
    first.unmount();
    html().className = '';
    const second = renderHook(() => useMotionPreference(), { wrapper });
    expect(second.result.current.calmField).toBe(true);
    expect(html()).toHaveClass('calm-field');
    act(() => second.result.current.setCalmField(false));
    expect(html()).not.toHaveClass('calm-field');
  });

  it('[UI2-01] falls back to off when storage is blocked', () => {
    blockStorage();
    expect(initialCalmField()).toBe(false);
    const { result } = renderHook(() => useMotionPreference(), { wrapper });
    act(() => result.current.setCalmField(true));
    expect(result.current.calmField).toBe(true);
    expect(html()).toHaveClass('calm-field');
  });
});

describe('theme names', () => {
  it('[UI2-01] defaults to Night when the OS cannot be asked, otherwise follows it', () => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    expect(initialTheme()).toBe('dark');
    osMedia(['prefers-color-scheme: dark']);
    expect(initialTheme()).toBe('dark');
    osMedia([]);
    expect(initialTheme()).toBe('light');
  });

  it('[UI2-01] accepts night/daylight, keeps the dark/light class names and storage values', () => {
    const { result } = renderHook(() => useTheme(), { wrapper });
    act(() => result.current.setTheme('daylight'));
    expect(result.current.theme).toBe('light');
    expect(result.current.themeName).toBe('daylight');
    expect(html()).toHaveClass('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
    act(() => result.current.setTheme('night'));
    expect(html()).toHaveClass('dark');
    expect(html()).not.toHaveClass('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
  });

  it('[UI2-01] reads a stored user-facing name as well as the class names', () => {
    window.localStorage.setItem(THEME_KEY, 'daylight');
    expect(initialTheme()).toBe('light');
    window.localStorage.setItem(THEME_KEY, 'light');
    expect(initialTheme()).toBe('light');
  });

  it('[UI2-01] falls back to the OS preference when storage is blocked', () => {
    blockStorage();
    osMedia(['prefers-color-scheme: dark']);
    expect(initialTheme()).toBe('dark');
  });
});
