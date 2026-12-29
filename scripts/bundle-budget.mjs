#!/usr/bin/env node
// UI-002 bundle budget (docs/design/AIROID_DESIGN.md §12, ADR-0010). Run after `vite build`.
//   initial JS  = the entry script + every chunk index.html preloads   ≤ 260 KB gzip
//   any lazy JS chunk (charts, routes)                                ≤ 230 KB gzip
//   all CSS                                                           ≤  45 KB gzip
// Wave 7 (docs/design/AIROID_DESIGN.md §22, ADR-0017):
//   the initial chunks contain no gsap, lenis, vanta or three
//   the fog chunk(s): everything holding vanta or three               ≤ 150 KB gzip
//   all chunks holding GSAP, together                                 ≤  65 KB gzip
// Which library a chunk holds is read from its sourcemap, so a build without maps fails.
// Usage: node scripts/bundle-budget.mjs [webDistDir]   (exit 1 when over budget)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const KB = 1024;
const BUDGET = {
  initialJs: 260 * KB,
  lazyJs: 230 * KB,
  css: 45 * KB,
  fogJs: 150 * KB,
  gsapJs: 65 * KB,
};
const MOTION_LIBS = /\/node_modules\/(gsap|lenis|vanta|three)\//;
const dist = path.resolve(process.argv[2] ?? 'web/dist');
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const assetsDir = path.join(dist, 'assets');
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(assetsDir, f)), { level: 9 }).length;
const files = fs.readdirSync(assetsDir);

const referenced = new Set(
  [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((m) => m[1]),
);
const js = files.filter((f) => f.endsWith('.js'));
const css = files.filter((f) => f.endsWith('.css'));
const initial = js.filter((f) => referenced.has(f));
const lazy = js.filter((f) => !referenced.has(f));

const fmt = (n) => `${(n / KB).toFixed(1)} KB`;
let failed = false;
const check = (label, size, limit) => {
  const ok = size <= limit;
  if (!ok) failed = true;
  console.log(`${ok ? '✓' : '✗'} ${label}: ${fmt(size)} gzip (budget ${fmt(limit)})`);
};

const count = (list) => `${list.length} file${list.length === 1 ? '' : 's'}`;
const total = (list) => list.reduce((s, f) => s + gz(f), 0);

const libs = new Map();
for (const f of js) {
  const map = path.join(assetsDir, `${f}.map`);
  if (!fs.existsSync(map)) {
    failed = true;
    console.log(`✗ ${f}: no sourcemap, cannot tell which libraries it holds`);
    libs.set(f, new Set());
    continue;
  }
  const { sources } = JSON.parse(fs.readFileSync(map, 'utf8'));
  libs.set(f, new Set(sources.map((s) => s.match(MOTION_LIBS)?.[1]).filter(Boolean)));
}
const holding = (...names) => js.filter((f) => names.some((n) => libs.get(f).has(n)));

check(`initial JS (${count(initial)})`, total(initial), BUDGET.initialJs);
const leaked = initial.filter((f) => libs.get(f).size > 0);
for (const f of leaked) {
  failed = true;
  console.log(`✗ initial chunk ${f} contains ${[...libs.get(f)].sort().join(', ')}`);
}
if (leaked.length === 0) console.log('✓ initial JS holds no gsap, lenis, vanta or three');
for (const f of lazy) check(`lazy chunk ${f}`, gz(f), BUDGET.lazyJs);
const fog = holding('vanta', 'three');
check(`fog JS, vanta + three (${count(fog)})`, total(fog), BUDGET.fogJs);
const gsap = holding('gsap');
check(`GSAP JS (${count(gsap)})`, total(gsap), BUDGET.gsapJs);
check(`CSS (${count(css)})`, total(css), BUDGET.css);
process.exit(failed ? 1 : 0);
