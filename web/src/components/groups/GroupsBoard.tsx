// The Groups board (docs/design/AIROID_DESIGN.md 19.1): a zone per group, the Ungrouped tray and
// the New group zone. Membership is edited by dragging (or the keyboard, or "Move to…").
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useDeviceSelection } from '../../app/deviceSelection';
import { useDevices, useGroups, useCanManageAny, useNoAccess } from '../../app/hooks';
import { NO_ACCESS_TEXT, NO_ACCESS_TITLE } from '../../lib/accessText';
import { useSelectionShortcuts } from '../overview/useSelectionShortcuts';
import { EmptyState } from '../states';
import {
  BoardContext,
  NEW_GROUP_ZONE,
  UNGROUPED_ZONE,
  type Board,
  type ZoneError,
} from './boardContext';
import { byName } from './order';
import { useMembershipMoves, type MoveTarget } from './useMembershipMoves';
import { GroupZone, NewGroupZone, UngroupedZone } from './Zones';

export function GroupsBoard() {
  const groups = useGroups();
  const devices = useDevices();
  const admin = useCanManageAny();
  const noAccess = useNoAccess();
  const { move } = useMembershipMoves();
  const { selected, renaming, selection } = useDeviceSelection();
  const navigate = useNavigate();
  const shortcuts = useSelectionShortcuts({
    selection,
    root: () => document.querySelector('.board'),
    open: (id) => void navigate(`/devices/${id}`),
  });
  const [pending, setPending] = useState<readonly string[] | undefined>(undefined);
  const [error, setError] = useState<ZoneError | undefined>(undefined);

  const groupedIds = new Set(groups.flatMap((g) => g.deviceIds));
  const ungrouped = devices.filter((d) => !groupedIds.has(d.id));
  // Chips in the order they appear on the board, for Shift ranges and the order of a selection.
  const order = [
    ...groups.flatMap((g) =>
      devices
        .filter((d) => g.deviceIds.includes(d.id))
        .sort(byName)
        .map((d) => d.id),
    ),
    ...[...ungrouped].sort(byName).map((d) => d.id),
  ];

  const run = async (ids: readonly string[], to: MoveTarget) => {
    setError(undefined);
    selection.clear();
    const active = document.activeElement;
    const fromMenu = active?.closest('[data-dnd-item]')?.getAttribute('data-dnd-item');
    const outcome = move(ids, to);
    // A menu move takes the focused chip elsewhere: follow it.
    if (fromMenu) {
      window.setTimeout(() =>
        document
          .querySelector<HTMLElement>(`[data-dnd-item="${fromMenu}"] [data-dnd-handle]`)
          ?.focus(),
      );
    }
    const { moved, error: message } = await outcome;
    if (message === undefined) return;
    const done = new Set(moved.map((x) => x.deviceId));
    setError({
      zoneId: to === null ? UNGROUPED_ZONE : typeof to === 'string' ? to : NEW_GROUP_ZONE,
      deviceIds: ids.filter((id) => !done.has(id)),
      message,
    });
  };

  const board: Board = {
    selected,
    select: (id, range) => selection.select(id, range, order),
    renaming,
    rename: selection.rename,
    payloadOf: (id) => (selected.has(id) ? order.filter((x) => selected.has(x)) : [id]),
    move: run,
    startGroup: (ids) => {
      setError(undefined);
      selection.clear();
      setPending(ids);
    },
    error,
  };

  return (
    <BoardContext.Provider value={board}>
      <div className="board" data-selecting={selected.size > 0 || undefined}>
        {groups.length === 0 ? (
          <EmptyState>
            {admin
              ? 'No groups yet. Create one to organise your devices.'
              : noAccess
                ? `${NO_ACCESS_TITLE}. ${NO_ACCESS_TEXT}`
                : 'No groups to show yet.'}
          </EmptyState>
        ) : (
          <ul className="group-list board__groups">
            {groups.map((g) => (
              <GroupZone key={g.id} group={g} devices={devices} />
            ))}
          </ul>
        )}
        {admin && (
          <>
            <UngroupedZone members={ungrouped} groupedIds={groupedIds} />
            <NewGroupZone pending={pending} onPending={setPending} />
          </>
        )}
      </div>
      {shortcuts}
    </BoardContext.Provider>
  );
}
