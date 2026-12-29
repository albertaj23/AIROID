// Pure helpers for Rooms (docs/design/AIROID_DESIGN.md 22, plan 3.4): which pages there are, in the
// Stage's order, and what a room's header says. Real reported values only.
import type { UiDevice } from '../../api/tolerant';
import {
  UNGROUPED_ID,
  buildClusters,
  memberCountText,
  type ClusterGroup,
} from '../overview/clusterLayout';

export interface Room {
  /** The group id, or `UNGROUPED_ID`. */
  id: string;
  name: string;
  ungrouped: boolean;
  devices: UiDevice[];
  /** The networks this page shows something of (more than one only for "Ungrouped"). */
  networkIds: string[];
}

/**
 * One room per group with members, by name, then "Ungrouped" holding the devices without a group
 * in the networks this account administers. Groups and devices are the ones in view.
 */
export function buildRooms(
  devices: readonly UiDevice[],
  groups: readonly (ClusterGroup & { networkId?: string | undefined })[],
  canManage: (networkId: string | undefined) => boolean,
): Room[] {
  const rooms: Room[] = [];
  for (const c of buildClusters(devices, groups)) {
    const members = c.ungrouped ? c.devices.filter((d) => canManage(d.networkId)) : c.devices;
    if (members.length === 0) continue;
    const own = c.ungrouped ? undefined : groups.find((g) => g.id === c.id)?.networkId;
    const ids = own ? [own] : members.flatMap((d) => d.networkId ?? []);
    rooms.push({
      id: c.id,
      name: c.ungrouped ? 'Ungrouped' : c.name,
      ungrouped: c.id === UNGROUPED_ID,
      devices: members,
      networkIds: [...new Set(ids)],
    });
  }
  return rooms;
}

/** "3 of 5 on": the devices with a `power`, on only if an online one says so. */
export function roomSummary(devices: readonly UiDevice[]): string {
  const powered = devices.filter((d) =>
    d.capabilities.some((c) => c.name === 'power' && c.type === 'boolean'),
  );
  const on = powered.filter((d) => d.status === 'online' && d.state?.reported.power === true);
  const offline = devices.filter((d) => d.status === 'offline').length;
  const head =
    powered.length > 0 ? `${on.length} of ${powered.length} on` : memberCountText(devices.length);
  return offline > 0 ? `${head} · ${offline} offline` : head;
}

/** The capability a tile's fill sets: a writable `brightness`, else a writable `volume`. */
export function levelOf(device: UiDevice) {
  for (const name of ['brightness', 'volume']) {
    const cap = device.capabilities.find((c) => c.name === name);
    if (cap?.writable && (cap.type === 'integer' || cap.type === 'number')) return cap;
  }
  return undefined;
}
