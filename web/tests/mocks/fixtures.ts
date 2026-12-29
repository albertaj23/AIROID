/**
 * Golden payloads from contracts/fixtures/valid (EXECUTION_PLAN §7.2: mocks are built from the
 * contract fixtures, never from invented shapes). Each call returns a fresh deep copy.
 */
const files = import.meta.glob('../../../contracts/fixtures/valid/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>;

const byName = new Map<string, unknown>();
for (const [path, value] of Object.entries(files)) {
  const name = path
    .split('/')
    .pop()!
    .replace(/\.json$/, '');
  byName.set(name, value);
}

export function fixture<T = unknown>(name: string): T {
  const v = byName.get(name);
  if (v === undefined) throw new Error(`no contract fixture named ${name}`);
  return structuredClone(v) as T;
}

export function fixtureNames(): string[] {
  return [...byName.keys()].sort();
}

const invalidFiles = import.meta.glob('../../../contracts/fixtures/invalid/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>;

/** A payload from contracts/fixtures/invalid (must be rejected by the schema). */
export function invalidFixture<T = unknown>(name: string): T {
  const entry = Object.entries(invalidFiles).find(([p]) => p.endsWith(`/${name}.json`));
  if (!entry) throw new Error(`no invalid contract fixture named ${name}`);
  return structuredClone(entry[1]) as T;
}

const forwardFiles = import.meta.glob('../../../contracts/fixtures/forward/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>;

/**
 * A payload from contracts/fixtures/forward: what a NEWER hub may send. The strict schemas reject
 * it; the client's tolerant parser must accept it (ADR-0007, WEB-006).
 */
export function forwardFixture<T = unknown>(name: string): T {
  const entry = Object.entries(forwardFiles).find(([p]) => p.endsWith(`/${name}.json`));
  if (!entry) throw new Error(`no forward contract fixture named ${name}`);
  return structuredClone(entry[1]) as T;
}
