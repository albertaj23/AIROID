/**
 * Automated WCAG 2.x contrast audit of the colour tokens in styles/tokens.css (design doc 3.5), for
 * Night (:root, :root.dark), Daylight (:root.light) and the OS-light fallback, so a token change
 * that makes text unreadable fails the build. The values are read from the CSS, never copied.
 *   text and status tokens on every surface: 4.5:1 · action text on ember: 4.5:1
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.join(__dirname, '../../src/styles/tokens.css'), 'utf8');

/** Custom properties declared in the first rule whose selector matches `selector`. */
function block(selector: RegExp): Record<string, string> {
  const m = selector.exec(css);
  if (!m) throw new Error(`no block ${selector}`);
  const start = css.indexOf('{', m.index) + 1;
  let depth = 1;
  let i = start;
  for (; i < css.length && depth > 0; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
  }
  const vars: Record<string, string> = {};
  for (const v of css.slice(start, i - 1).matchAll(/--([a-z0-9-]+):\s*([^;]+);/g))
    vars[v[1]!] = v[2]!.trim();
  return vars;
}

const nightTokens = block(/^:root,\s*:root\.dark\s*\{/m);
const daylightTokens = block(/^:root\.light\s*\{/m);
const osLightTokens = block(/^\s*:root:not\(\.dark\)\s*\{/m);

/** Semantic aliases (3.3) resolve to the palette names; resolve them for the test. */
const aliases = block(/^:root\s*\{\s*\/\* semantic aliases/m);
function resolve(theme: Record<string, string>, name: string): string | undefined {
  let v: string | undefined = theme[name] ?? aliases[name];
  for (let n = 0; n < 5 && v?.startsWith('var('); n++) {
    const ref = /var\(--([a-z0-9-]+)\)/.exec(v)![1]!;
    v = theme[ref] ?? aliases[ref];
  }
  return v;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

const SURFACES = ['bg', 'surface', 'surface-raised', 'surface-hover'] as const;
/** Text and status tokens (3.5) and the action colour when it is used as text/link/outline. */
const FOREGROUNDS = [
  'text',
  'text-muted',
  'action',
  'ok',
  'warn',
  'danger',
  'info',
  'unknown',
  'focus',
] as const;

describe('colour contrast (UI-002, WCAG 2.x)', () => {
  it('[UI-001] the ratio function matches known values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });

  it('[UI-002] the OS-light fallback uses exactly the Daylight tokens', () => {
    expect(osLightTokens).toEqual(daylightTokens);
  });

  it('[UI-002] both themes define every palette token the design lists', () => {
    for (const t of [nightTokens, daylightTokens]) {
      for (const k of [
        'ink-0',
        'ink-1',
        'ink-2',
        'ink-3',
        'text',
        'text-muted',
        'ember',
        'phosphor',
      ])
        expect(t[k], k).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  for (const [name, theme] of [
    ['Night', nightTokens],
    ['Daylight', daylightTokens],
    ['OS light fallback', osLightTokens],
  ] as const) {
    it(`[UI-002][NFR-ACC] ${name}: every text and status token is >= 4.5:1 on every surface`, () => {
      const failures: string[] = [];
      for (const fg of FOREGROUNDS) {
        for (const bg of SURFACES) {
          const f = resolve(theme, fg);
          const b = resolve(theme, bg);
          if (!f || !b || !f.startsWith('#') || !b.startsWith('#')) {
            failures.push(`${fg} on ${bg}: token missing`);
            continue;
          }
          const r = contrast(f, b);
          if (r < 4.5) failures.push(`${fg} ${f} on ${bg} ${b}: ${r.toFixed(2)} < 4.5`);
        }
      }
      expect(failures).toEqual([]);
    });

    it(`[UI-002][NFR-ACC] ${name}: action text on ember is >= 4.5:1`, () => {
      const r = contrast(resolve(theme, 'action-text')!, resolve(theme, 'action')!);
      expect(r).toBeGreaterThanOrEqual(4.5);
    });
  }
});
