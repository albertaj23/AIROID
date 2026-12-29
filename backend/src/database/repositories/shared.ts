/** Helpers shared by the SQLite repositories (BE-001). */
import type { Page, PageRequest } from '../../core/repositories.js';

export const byIdAsc = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const sortKeys = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => byIdAsc(a, b)));

/** Drops keys whose value is null/undefined (contract: optional fields are absent, never null). */
export function compact<T extends object>(o: T): T {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) out[k] = v;
  return out as T;
}

/** SQLite's default limit on bound parameters is far above this; chunks keep IN (...) lists small. */
const CHUNK = 500;
export function chunked<T, R>(items: readonly T[], fn: (chunk: T[]) => R[]): R[] {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(...fn(items.slice(i, i + CHUNK)));
  return out;
}

/** Rows fetched newest-first with limit + 1 → a page with nextCursor when more exist. */
export function toPage<T extends { id: string }>(rows: T[], req: PageRequest): Page<T> {
  const items = rows.slice(0, req.limit);
  const last = items.at(-1);
  return rows.length > req.limit && last ? { items, nextCursor: last.id } : { items };
}
