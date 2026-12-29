// Pure helpers for the Overview Stage, Dock and Focus sheet (docs/design/AIROID_DESIGN.md 9.3):
// which devices stand on the floor line, what the summary says, and the state caption.
import type { UiDevice } from '../../api/tolerant';
import { formatValue } from '../../lib/format';

/** Objects drawn on the Stage; the rest are reached through "+n more". */
export const STAGE_MAX = 8;

/** Scroll progress (0 to 1) at which the Stage has become the Dock. */
export const DOCK_AT = 0.6;

export interface StageGroup {
  id: string;
  name: string;
}

/** By group name (ungrouped last), then by device name. Does not change the input. */
export function orderForStage(
  devices: readonly UiDevice[],
  groups: readonly StageGroup[],
): UiDevice[] {
  const rank = (d: UiDevice): [number, string] => {
    const g = groups.find((x) => d.groupIds.includes(x.id));
    return g ? [0, g.name] : [1, ''];
  };
  const coll = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  return [...devices].sort((a, b) => {
    const [ra, ga] = rank(a);
    const [rb, gb] = rank(b);
    return (
      ra - rb || coll.compare(ga, gb) || coll.compare(a.name, b.name) || a.id.localeCompare(b.id)
    );
  });
}

export function stageSlice<T>(ordered: readonly T[]): { shown: T[]; more: number } {
  return { shown: ordered.slice(0, STAGE_MAX), more: Math.max(0, ordered.length - STAGE_MAX) };
}

export function greeting(hour: number): string {
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export interface Counts {
  total: number;
  online: number;
  offline: number;
  unknown: number;
}

export function countDevices(devices: readonly Pick<UiDevice, 'status'>[]): Counts {
  const online = devices.filter((d) => d.status === 'online').length;
  const offline = devices.filter((d) => d.status === 'offline').length;
  return { total: devices.length, online, offline, unknown: devices.length - online - offline };
}

/** "5 devices · 4 online · 1 offline"; unknown devices are named only when there are some. */
export function summaryText(c: Counts): string {
  if (c.total === 0) return 'No devices yet';
  const parts = [`${c.total} device${c.total === 1 ? '' : 's'}`, `${c.online} online`];
  if (c.offline > 0) parts.push(`${c.offline} offline`);
  if (c.unknown > 0) parts.push(`${c.unknown} unknown`);
  return parts.join(' · ');
}

/** The one-line state under an Object: "On · 60 %", "21.5 °C", "Offline". Real reported values only. */
export function stateCaption(device: UiDevice): string {
  if (device.status === 'offline') return 'Offline';
  if (device.status === 'unknown') return 'Unknown';
  const reported = device.state?.reported ?? {};
  const parts: string[] = [];
  const power = reported.power;
  if (typeof power === 'boolean') parts.push(power ? 'On' : 'Off');
  const off = power === false;
  for (const c of device.capabilities) {
    if (c.type === 'unsupported' || c.name === 'power') continue;
    const v = reported[c.name];
    if (v === undefined || typeof v === 'boolean') continue;
    if (off && c.writable) continue; // a dimmed-off light has no brightness to speak of
    parts.push(formatValue(v, c));
    if (parts.length >= 2) break;
  }
  return parts.length > 0 ? parts.join(' · ') : 'Online';
}

/** Index of the chip to focus after an arrow key, wrapping at both ends. */
export function rovingIndex(current: number, key: string, count: number): number | undefined {
  if (count === 0) return undefined;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}
