// CSS-variable bridge (docs/design/AIROID_DESIGN.md 10.2). Charts never hard-code colours: every
// colour and font is read from the live tokens, and `useChartTheme` re-reads them when the <html>
// class changes (Night / Daylight).
import { useEffect, useState } from 'react';

const VARS = {
  text: '--text',
  muted: '--text-muted',
  border: '--border',
  glass: '--glass',
  ok: '--ok',
  warn: '--warn',
  danger: '--danger',
  info: '--info',
  unknown: '--unknown',
  action: '--action',
  surface: '--surface-raised',
} as const;

export interface ChartColors {
  text: string;
  muted: string;
  border: string;
  glass: string;
  ok: string;
  warn: string;
  danger: string;
  info: string;
  unknown: string;
  action: string;
  surface: string;
}

export interface ChartTheme {
  colors: ChartColors;
  fontBody: string;
  fontMono: string;
  /** Defaults merged under every chart option by the EChart wrapper. */
  base: Record<string, unknown>;
  /** Axis defaults to spread into a chart's own xAxis / yAxis. */
  axes: { category: Record<string, unknown>; value: Record<string, unknown> };
}

/** zrender parses `rgb(r g b / a)` poorly; turn modern syntax into `rgba(r, g, b, a)`. */
export function normalizeColor(value: string): string {
  const m = value
    .trim()
    .match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+)(%?))?\s*\)$/i);
  if (!m) return value.trim();
  const a = m[4] === undefined ? 1 : m[5] ? Number(m[4]) / 100 : Number(m[4]);
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${a})`;
}

const read = (cs: CSSStyleDeclaration, name: string): string => cs.getPropertyValue(name).trim();

/** Reads the tokens now. A missing token yields the CSS keyword `gray`, so a gap is visible. */
export function buildTheme(root: HTMLElement = document.documentElement): ChartTheme {
  const cs = getComputedStyle(root);
  const colors = {} as ChartColors;
  for (const [k, v] of Object.entries(VARS)) {
    colors[k as keyof ChartColors] = normalizeColor(read(cs, v) || 'gray');
  }
  const fontBody = read(cs, '--font-body') || 'sans-serif';
  const fontMono = read(cs, '--font-mono') || 'monospace';
  const axisLabel = { color: colors.muted, fontFamily: fontBody, fontSize: 12 };
  const axis = {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel,
    splitLine: { show: false },
  };
  const base = {
    textStyle: { color: colors.text, fontFamily: fontBody },
    color: [colors.info, colors.ok, colors.warn, colors.danger, colors.unknown],
    backgroundColor: 'transparent',
    animationDuration: 600,
    animationEasing: 'cubicOut',
    aria: { enabled: true },
    grid: { left: 8, right: 8, top: 24, bottom: 8, containLabel: true, show: false },
    // Canvas text tooltips: HTML tooltips would need inline style attributes, which the CSP blocks.
    tooltip: {
      renderMode: 'richText',
      backgroundColor: colors.glass,
      borderWidth: 1,
      borderColor: colors.border,
      padding: [8, 12],
      textStyle: { color: colors.text, fontFamily: fontMono, fontSize: 12 },
    },
    legend: { textStyle: { color: colors.muted, fontFamily: fontBody, fontSize: 12 } },
  };
  // Only a faint horizontal baseline: the category axis draws one line in --border, the value
  // axis has no split lines at all.
  const axes = {
    category: { ...axis, axisLine: { show: true, lineStyle: { color: colors.border } } },
    value: { ...axis },
  };
  return { colors, fontBody, fontMono, base, axes };
}

const MERGED_KEYS = ['tooltip', 'legend', 'grid', 'textStyle', 'aria'] as const;

/** Theme defaults under the chart's own option; the object-valued keys merge one level deep. */
export function mergeWithTheme(
  base: Record<string, unknown>,
  option: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base, ...option };
  for (const k of MERGED_KEYS) {
    const b = base[k];
    const o = option[k];
    if (b && o && typeof b === 'object' && typeof o === 'object' && !Array.isArray(o)) {
      out[k] = { ...(b as object), ...(o as object) };
    }
  }
  // A legend is opt-in: the theme only styles one that a chart asks for.
  if (!option['legend']) delete out['legend'];
  return out;
}

/** The tokens, re-read whenever the <html> class changes. */
export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState<ChartTheme>(() => buildTheme());
  useEffect(() => {
    const root = document.documentElement;
    let last = root.className;
    const mo = new MutationObserver(() => {
      if (root.className === last) return;
      last = root.className;
      setTheme(buildTheme());
    });
    mo.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  return theme;
}
