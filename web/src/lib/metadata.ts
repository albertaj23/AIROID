import type { Metadata } from '@nexus/contracts';

export type MetaType = 'string' | 'number' | 'boolean';

export interface MetaRow {
  /** Stable key for React lists. */
  rowId: number;
  key: string;
  type: MetaType;
  value: string;
}

let nextRowId = 1;

export function newRow(): MetaRow {
  return { rowId: nextRowId++, key: '', type: 'string', value: '' };
}

export function metadataToRows(m: Metadata): MetaRow[] {
  return Object.entries(m).map(([key, v]) => ({
    rowId: nextRowId++,
    key,
    type: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string',
    value: String(v),
  }));
}

/** Basic form check only; the server validates the real limits. */
export function rowsToMetadata(
  rows: readonly MetaRow[],
): { ok: true; metadata: Metadata } | { ok: false; error: string } {
  const out: Metadata = {};
  for (const r of rows) {
    const key = r.key.trim();
    if (!key && !r.value.trim()) continue; // blank row
    if (!key) return { ok: false, error: 'Every metadata entry needs a key.' };
    if (key in out) return { ok: false, error: `Duplicate metadata key "${key}".` };
    if (r.type === 'number') {
      const n = Number(r.value);
      if (r.value.trim() === '' || !Number.isFinite(n)) {
        return { ok: false, error: `Metadata "${key}" must be a number.` };
      }
      out[key] = n;
    } else if (r.type === 'boolean') {
      out[key] = r.value === 'true';
    } else {
      out[key] = r.value;
    }
  }
  return { ok: true, metadata: out };
}
