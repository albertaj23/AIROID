// Pure model for the explorer's search and filter chips. Everything is local: it filters the
// devices that are already loaded, nothing is sent to the hub.
import type { ConnectionStatus } from '@nexus/contracts';
import type { UiDevice } from '../../api/tolerant';
import { CATEGORIES, categoryOf, type Category } from '../../lib/format';

export interface ExplorerFilter {
  query: string;
  /** `null` means "All" for the Show dropdown and each chip row. */
  show: Category | null;
  status: ConnectionStatus | null;
  group: string | null;
}

export const NO_FILTER: ExplorerFilter = { query: '', show: null, status: null, group: null };

export const STATUS_CHIPS: readonly { value: ConnectionStatus; label: string }[] = [
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
  { value: 'unknown', label: 'Unknown' },
];

export function isFiltering(f: ExplorerFilter): boolean {
  return f.query.trim() !== '' || f.show !== null || f.status !== null || f.group !== null;
}

export function filterDevices(devices: readonly UiDevice[], f: ExplorerFilter): UiDevice[] {
  const words = f.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return devices.filter((d) => {
    if (f.show && categoryOf(d) !== f.show) return false;
    if (f.status && d.status !== f.status) return false;
    if (f.group && !d.groupIds.includes(f.group)) return false;
    if (words.length === 0) return true;
    const hay = `${d.name} ${d.type} ${d.unknownType ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** "Showing 3 of 12 devices" while filtering; "12 devices" otherwise. */
export function resultText(shown: number, total: number, filtering: boolean): string {
  const noun = total === 1 ? 'device' : 'devices';
  return filtering ? `Showing ${shown} of ${total} ${noun}` : `${total} ${noun}`;
}

/** The `?show=` URL value; anything else (or nothing) is "All". */
export function parseShow(value: string | null): Category | null {
  return CATEGORIES.find((c) => c.value === value)?.value ?? null;
}

export function countByCategory(devices: readonly UiDevice[]): Record<Category, number> {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.value, 0])) as Record<
    Category,
    number
  >;
  for (const d of devices) counts[categoryOf(d)] += 1;
  return counts;
}
