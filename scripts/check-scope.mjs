#!/usr/bin/env node
// Scope guard (EXECUTION_PLAN §5.2/§5.4): the files a task branch changed must match the
// "Allowed:" globs on its card in docs/TASK_LEDGER.md (plus docs/ledger-notes/<ID>.md).
// Usage: scripts/check-scope.mjs <TASK-ID>[,<TASK-ID>...] [base-ref]   (base defaults to develop)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [idArg, base = 'develop'] = process.argv.slice(2);
const id = idArg;
if (!id) {
  console.error('usage: check-scope.mjs <TASK-ID> [base-ref]');
  process.exit(2);
}
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const ledger = fs.readFileSync(path.join(root, 'docs/TASK_LEDGER.md'), 'utf8');

/** Finds the card: from a line starting with **<ID> to the next card header. */
export function allowedGlobs(text, taskId) {
  const lines = text.split('\n');
  const start = lines.findIndex(
    (l) => l.startsWith(`**${taskId} `) || l.startsWith(`- **${taskId} `),
  );
  if (start < 0) return null;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^(- )?\*\*[A-Z]+-\d{3} /.test(l)) break;
    const m = l.match(/Allowed:\s*(.*)$/);
    if (m) return [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]);
  }
  return [];
}
/** Expands one level of {a,b} braces (enough for ledger globs). */
export function expand(glob) {
  const m = glob.match(/\{([^{}]+)\}/);
  if (!m) return [glob];
  return m[1].split(',').flatMap((alt) => expand(glob.replace(m[0], alt)));
}

const taskIds = id
  .split(',')
  .map((x) => x.trim())
  .filter(Boolean);
const patterns = [];
for (const tid of taskIds) {
  const globs = allowedGlobs(ledger, tid);
  if (globs === null) {
    console.error(`check-scope: no card for ${tid} in TASK_LEDGER.md`);
    process.exit(2);
  }
  patterns.push(...globs.flatMap(expand), `docs/ledger-notes/${tid}.md`);
}
const changed = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean);
/**
 * `path.matchesGlob` never lets `**` match dotfiles, so `relay/**` would reject `relay/.env.example`.
 * A dotfile counts as inside when the same path without the leading dots matches.
 */
const inside = (f, p) =>
  path.matchesGlob(f, p) || path.matchesGlob(f.replace(/(^|\/)\.(?=[^/])/g, '$1'), p);
const outside = changed.filter((f) => !patterns.some((p) => inside(f, p)));

console.log(
  `check-scope ${id}: ${changed.length} changed file(s); allowed: ${patterns.join(', ')}`,
);
if (outside.length) {
  console.error(`✗ ${outside.length} file(s) outside scope:\n  ${outside.join('\n  ')}`);
  process.exit(1);
}
console.log('✓ all changes inside the task scope');
