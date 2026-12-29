// Moving devices between groups (ADR-0012, docs/design/AIROID_DESIGN.md 19): optimistic, rolled
// back on failure, announced by a toast with Undo. Shared by the Groups board and Overview Arrange
// mode. No confirmation dialog: the gesture is the confirmation.
//
//   const { move, undo } = useMembershipMoves();
//   await move(deviceIds, groupId);                     into a group
//   await move(deviceIds, null);                        out, to Ungrouped
//   await move(deviceIds, { newGroupName: 'Office' });  into a new group
//     → { moved, error? }: `moved` is what really changed ({ deviceId, fromGroupId?, toGroupId? }),
//       also when some calls failed; `error` is the message to show in place.
//   undo(moved)   moves each device back, unless it has been moved again since; when the move
//                 created a group (`createdGroupId`), that group is deleted once it is empty again.
import type { Group, MovedDevice } from '@nexus/contracts';
import { offerEveryone } from '../../app/offerEveryone';
import { useMemo } from 'react';
import { errorMessage } from '../../api/errors';
import { useServices } from '../../app/hooks';
import type { AppServices } from '../../app/services';
import { commonNetwork, MIXED_NETWORKS, OTHER_NETWORK } from './moveRules';
import { pulseBus } from '../ambient/pulseBus';

export type MoveTarget = string | null | { newGroupName: string };

export interface MoveOutcome {
  moved: MovedDevice[];
  /** Set when some or all devices could not be moved. */
  error?: string;
  /** The group this move created ({ newGroupName }); Undo deletes it again once it is empty. */
  createdGroupId?: string;
}

export interface MembershipMoves {
  move: (deviceIds: readonly string[], to: MoveTarget) => Promise<MoveOutcome>;
  undo: (moved: readonly MovedDevice[], createdGroupId?: string) => Promise<void>;
}

const PENDING_PREFIX = 'pending-group-';
/** True for the placeholder shown while a new group is being created. */
export const isPendingGroup = (id: string): boolean => id.startsWith(PENDING_PREFIX);

const groupOf = (groups: readonly Group[], deviceId: string): Group | undefined =>
  groups.find((g) => g.deviceIds.includes(deviceId));

let pendingSeq = 0;

export function createMembershipMoves(services: AppServices): MembershipMoves {
  const { api, store, toasts } = services;
  const groups = () => store.getSnapshot().groups;

  /**
   * Relocates devices in the store, working from what it holds now. A move is skipped when the
   * device is no longer where `from` says (someone else moved it meanwhile).
   */
  function relocate(moves: readonly MovedDevice[]): void {
    const next = new Map<string, string[]>();
    const idsOf = (groupId: string) => {
      const held = next.get(groupId);
      if (held) return held;
      const g = groups().find((x) => x.id === groupId);
      return g ? [...g.deviceIds] : undefined;
    };
    for (const m of moves) {
      if (groupOf(groups(), m.deviceId)?.id !== m.fromGroupId) continue;
      if (m.fromGroupId !== undefined) {
        const ids = idsOf(m.fromGroupId);
        if (ids)
          next.set(
            m.fromGroupId,
            ids.filter((id) => id !== m.deviceId),
          );
      }
      if (m.toGroupId !== undefined) {
        const ids = idsOf(m.toGroupId);
        if (ids)
          next.set(m.toGroupId, [...ids.filter((id) => id !== m.deviceId), m.deviceId].sort());
      }
    }
    for (const [id, deviceIds] of next) {
      const g = groups().find((x) => x.id === id);
      if (g) store.applyGroup(id, { ...g, deviceIds }, false);
    }
  }

  const revert = (moves: readonly MovedDevice[]) =>
    relocate(
      moves.map((m) => ({
        deviceId: m.deviceId,
        fromGroupId: m.toGroupId,
        toGroupId: m.fromGroupId,
      })),
    );

  const plan = (deviceIds: readonly string[], to: string | undefined): MovedDevice[] =>
    [...new Set(deviceIds)]
      .map((deviceId) => ({
        deviceId,
        fromGroupId: groupOf(groups(), deviceId)?.id,
        toGroupId: to,
      }))
      .filter((m) => m.fromGroupId !== m.toGroupId);

  const deviceName = (id: string) => store.getSnapshot().byId[id]?.name ?? 'device';
  const groupName = (id: string | undefined) => groups().find((g) => g.id === id)?.name;
  const whatMoved = (moved: readonly MovedDevice[]) =>
    moved.length === 1 ? deviceName(moved[0]!.deviceId) : `${moved.length} devices`;

  /** "Moved Hall light to Living room" or "Removed Hall light from Kitchen", with Undo. */
  function announceMoved(moved: readonly MovedDevice[], createdGroupId?: string): void {
    const what = whatMoved(moved);
    const to = groupName(moved[0]!.toGroupId);
    const froms = new Set(moved.map((m) => m.fromGroupId));
    const from = froms.size === 1 ? groupName(moved[0]!.fromGroupId) : undefined;
    const message = to
      ? `Moved ${what} to ${to}`
      : `Removed ${what} from ${from ?? 'their groups'}`;
    toasts.push('success', message, undefined, {
      emphasis: [what, to ?? from ?? ''],
      action: { label: 'Undo', run: () => void undo(moved, createdGroupId) },
    });
  }

  function pulse(moved: readonly MovedDevice[]): void {
    // After the board has drawn the device in its new place.
    window.setTimeout(() => {
      for (const m of moved) {
        const id = `move:${m.deviceId}:${++pendingSeq}`;
        if (pulseBus.sendToDevice(m.deviceId, id)) pulseBus.resolve(id, 'ok');
      }
    }, 0);
  }

  /** One API call per destination (or per removed device); failed moves are rolled back. */
  async function send(planned: readonly MovedDevice[]): Promise<MoveOutcome> {
    const calls: { moves: MovedDevice[]; run: () => ReturnType<typeof api.addGroupMembers> }[] = [];
    const additions = new Map<string, MovedDevice[]>();
    for (const m of planned) {
      if (m.toGroupId !== undefined) {
        additions.set(m.toGroupId, [...(additions.get(m.toGroupId) ?? []), m]);
      } else {
        calls.push({
          moves: [m],
          run: () => api.removeGroupMember(m.fromGroupId!, m.deviceId),
        });
      }
    }
    for (const [to, moves] of additions) {
      calls.push({
        moves,
        run: () => api.addGroupMembers(to, { deviceIds: moves.map((m) => m.deviceId) }),
      });
    }
    const results = await Promise.allSettled(calls.map((c) => c.run()));
    const moved: MovedDevice[] = [];
    const failed: MovedDevice[] = [];
    let error: string | undefined;
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') {
        store.applyGroup(r.value.group.id, r.value.group, false);
        // The hub's list: only the devices whose group really changed.
        moved.push(...r.value.moved);
      } else {
        failed.push(...calls[i]!.moves);
        error = errorMessage(r.reason);
      }
    });
    if (error === undefined) return { moved };
    revert(failed);
    toasts.push('error', `Could not move ${whatMoved(failed)}: ${error}`);
    return { moved, error };
  }

  const devicesOf = (ids: readonly string[]) =>
    ids.flatMap((id) => store.getSnapshot().byId[id] ?? []);
  const refuse = (message: string): MoveOutcome => {
    toasts.push('error', message);
    return { moved: [], error: message };
  };

  async function createWith(deviceIds: readonly string[], name: string): Promise<MoveOutcome> {
    const network = commonNetwork(devicesOf(deviceIds));
    if (!network) return refuse(MIXED_NETWORKS);
    const { networkId } = network;
    const inNetwork = networkId === undefined ? {} : { networkId };
    const tempId = `${PENDING_PREFIX}${++pendingSeq}`;
    const planned = plan(deviceIds, tempId);
    const stamp = new Date(services.now()).toISOString();
    store.applyGroup(
      tempId,
      { id: tempId, name, deviceIds: [], createdAt: stamp, updatedAt: stamp, ...inNetwork },
      false,
    );
    relocate(planned);
    try {
      const group = await api.createGroup({
        name,
        deviceIds: planned.map((m) => m.deviceId),
        ...inNetwork,
      });
      store.applyGroup(tempId, undefined, true);
      const moved = planned.map((m) => ({ ...m, toGroupId: group.id }));
      relocate(moved.map((m) => ({ ...m, toGroupId: undefined })));
      store.applyGroup(group.id, group, false);
      void offerEveryone({ api, toasts }, group);
      return { moved, createdGroupId: group.id };
    } catch (e) {
      revert(planned);
      store.applyGroup(tempId, undefined, true);
      const error = errorMessage(e);
      toasts.push('error', `Could not create ${name}: ${error}`);
      return { moved: [], error };
    }
  }

  async function move(deviceIds: readonly string[], to: MoveTarget): Promise<MoveOutcome> {
    let outcome: MoveOutcome;
    const target = typeof to === 'string' ? groups().find((g) => g.id === to) : undefined;
    if (target && devicesOf(deviceIds).some((d) => d.networkId !== target.networkId))
      return refuse(OTHER_NETWORK);
    if (to !== null && typeof to === 'object') {
      outcome = await createWith(deviceIds, to.newGroupName);
    } else {
      const planned = plan(deviceIds, to ?? undefined);
      if (planned.length === 0) return { moved: [] };
      relocate(planned);
      outcome = await send(planned);
    }
    if (outcome.moved.length > 0) {
      announceMoved(outcome.moved, outcome.createdGroupId);
      pulse(outcome.moved);
    }
    return outcome;
  }

  async function undo(moved: readonly MovedDevice[], createdGroupId?: string): Promise<void> {
    // Only devices that are still where this move put them, and whose old group still exists.
    const still = moved.filter((m) => groupOf(groups(), m.deviceId)?.id === m.toGroupId);
    const back = still
      .filter((m) => m.fromGroupId === undefined || groupName(m.fromGroupId) !== undefined)
      .map((m) => ({ deviceId: m.deviceId, fromGroupId: m.toGroupId, toGroupId: m.fromGroupId }));
    if (back.length < moved.length) {
      toasts.push('info', 'Some devices have changed since, so they were not moved back.');
    }
    if (back.length > 0) {
      relocate(back);
      const outcome = await send(back);
      if (outcome.moved.length > 0) pulse(outcome.moved);
      if (outcome.error !== undefined) return;
    }
    // Undoing "drop on New group" also takes the new group away, but only if nothing else was
    // added to it meanwhile.
    if (createdGroupId === undefined) return;
    const created = groups().find((g) => g.id === createdGroupId);
    if (!created || created.deviceIds.length > 0) return;
    try {
      await api.deleteGroup(createdGroupId);
      store.applyGroup(createdGroupId, undefined, true);
    } catch (e) {
      toasts.push('error', `Could not remove ${created.name}: ${errorMessage(e)}`);
    }
  }

  return { move, undo };
}

export function useMembershipMoves(): MembershipMoves {
  const services = useServices();
  return useMemo(() => createMembershipMoves(services), [services]);
}
