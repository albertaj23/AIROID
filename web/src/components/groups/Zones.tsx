// The three kinds of drop zone on the Groups board (19.1): a group, the Ungrouped tray and the
// New group zone.
import type { Group } from '@nexus/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState, useSyncExternalStore, type FormEvent, type MouseEvent } from 'react';
import { errorMessage } from '../../api/errors';
import type { UiDevice } from '../../api/tolerant';
import { useCanManage, useServices } from '../../app/hooks';
import { useNetworkLabel } from '../networks/createTarget';
import { useMoveRules } from './moveRules';
import { ConfirmDialog } from '../ConfirmDialog';
import { useDropZone } from '../dnd';
import { useDndController } from '../dnd';
import { AddDevicesDialog } from './AddDevicesDialog';
import { NEW_GROUP_ZONE, UNGROUPED_ZONE, useBoard } from './boardContext';
import { GroupActions } from './GroupActions';
import { CreateGroupForm, EditGroupForm } from './GroupForms';
import { groupStatusSummary } from './groupModel';
import { GroupResults } from './GroupResults';
import { MemberList } from './MemberList';
import { useGroupCommand } from './useGroupCommand';
import { isPendingGroup } from './useMembershipMoves';
import { BorderBeam } from '../ui/BorderBeam';

/** The first dragged device, when the drag is over the zone and did not start there. */
function useIncoming(isOver: boolean, isSource: boolean): UiDevice | undefined {
  const controller = useDndController();
  const { store } = useServices();
  const drag = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  if (!isOver || isSource) return undefined;
  return store.getSnapshot().byId[drag.payload[0] ?? ''];
}

function ZoneStatus({ members }: { members: readonly UiDevice[] }) {
  return (
    <p className="group-panel__status">
      <span>{members.length === 1 ? '1 device' : `${members.length} devices`}</span>
      {members.length > 0 && (
        <>
          {' · '}
          <span>{groupStatusSummary(members)}</span>
        </>
      )}
    </p>
  );
}

function ZoneNotes({ zoneId, leaving }: { zoneId: string; leaving: string | undefined }) {
  const { error } = useBoard();
  return (
    <>
      {leaving && <p className="zone__leaving">Leaving {leaving}</p>}
      {error?.zoneId === zoneId && (
        <p className="zone__error error" role="alert">
          Could not move: {error.message}
        </p>
      )}
    </>
  );
}

export function GroupZone({ group, devices }: { group: Group; devices: readonly UiDevice[] }) {
  const { api, store } = useServices();
  const board = useBoard();
  const admin = useCanManage(group.networkId);
  const rules = useMoveRules();
  const network = useNetworkLabel()(group.networkId);
  const [editing, setEditing] = useState<'name' | 'description' | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);
  const del = useMutation({
    mutationFn: () => api.deleteGroup(group.id),
    onSuccess: () => store.applyGroup(group.id, undefined, true),
  });
  const members = devices.filter((d) => group.deviceIds.includes(d.id));
  const { items, pending: running } = useGroupCommand(group.id);
  const resultOf = (id: string) => items.find((i) => i.deviceId === id)?.state;
  const pending = isPendingGroup(group.id);
  const { attach, zoneProps, active, isOver, isSource, isLeaving } = useDropZone({
    id: group.id,
    label: group.name,
    count: members.length,
    accepts: (ids) =>
      !pending && ids.some((id) => !group.deviceIds.includes(id)) && rules.into(ids, group),
    onDrop: (ids) => void board.move(ids, group.id),
  });
  const incoming = useIncoming(isOver, isSource);
  /** A menu choice: closes the <details> it sits in. */
  const pick = (act: () => void) => (e: MouseEvent<HTMLElement>) => {
    e.currentTarget.closest('details')?.removeAttribute('open');
    act();
  };

  return (
    <li className="group-row" aria-label={group.name}>
      <div
        ref={attach}
        {...zoneProps}
        className="panel zone beam-host"
        role="group"
        aria-label={group.name}
        data-active={active || undefined}
        data-over={(isOver && !isSource) || undefined}
      >
        {((isOver && !isSource) || running) && <BorderBeam />}
        <div className="zone__head">
          <div>
            <h2>{group.name}</h2>
            {network && <p className="muted small zone__network">{network}</p>}
            {group.description && <p className="muted">{group.description}</p>}
          </div>
          {admin && !pending && (
            <div className="zone__tools">
              <button
                type="button"
                className="zone__add"
                aria-haspopup="dialog"
                aria-label={`Add devices to ${group.name}`}
                onClick={() => setAdding(true)}
              >
                Add devices
              </button>
              <details className="zone-menu">
                <summary aria-label={`Options for ${group.name}`}>⋯</summary>
                <div className="zone-menu__list">
                  <button type="button" onClick={pick(() => setEditing('name'))}>
                    Rename
                  </button>
                  <button type="button" onClick={pick(() => setEditing('description'))}>
                    Description
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={pick(() => setConfirming(true))}
                  >
                    Delete
                  </button>
                </div>
              </details>
            </div>
          )}
        </div>
        <ZoneStatus members={members} />
        <ZoneNotes zoneId={group.id} leaving={isLeaving ? group.name : undefined} />
        <MemberList
          label={`Devices in ${group.name}`}
          members={members}
          groupId={group.id}
          incoming={incoming}
          resultOf={resultOf}
        />
        {!pending && <GroupActions group={group} members={members} />}
        <GroupResults groupId={group.id} />
        {admin && editing && (
          <EditGroupForm
            key={editing}
            group={group}
            focus={editing}
            onDone={() => setEditing(undefined)}
          />
        )}
      </div>
      {admin && adding && (
        <AddDevicesDialog
          groupId={group.id}
          groupName={group.name}
          onAdd={(ids) => void board.move(ids, group.id)}
          onClose={() => setAdding(false)}
        />
      )}
      {admin && confirming && (
        <ConfirmDialog
          title={`Delete group ${group.name}?`}
          confirmLabel="Slide to delete group"
          busyLabel="Deleting…"
          successLabel="Deleted"
          busy={del.isPending}
          error={del.error ? errorMessage(del.error) : undefined}
          onConfirm={() => del.mutateAsync()}
          onCancel={() => {
            del.reset();
            setConfirming(false);
          }}
        >
          <p>The group is deleted. Its devices are kept.</p>
        </ConfirmDialog>
      )}
    </li>
  );
}

export function UngroupedZone({
  members,
  groupedIds,
}: {
  members: readonly UiDevice[];
  groupedIds: ReadonlySet<string>;
}) {
  const board = useBoard();
  const rules = useMoveRules();
  const { attach, zoneProps, active, isOver, isSource, isLeaving } = useDropZone({
    id: UNGROUPED_ZONE,
    label: 'Ungrouped',
    count: members.length,
    accepts: (ids) => ids.some((id) => groupedIds.has(id)) && rules.into(ids, undefined),
    onDrop: (ids) => void board.move(ids, null),
    describeDrop: (item, from) =>
      `Removed ${item}${from ? ` from ${from}` : ' from its group'}. Undo available.`,
  });
  const incoming = useIncoming(isOver, isSource);
  return (
    <section className="group-panel--ungrouped" aria-label="Ungrouped">
      <div
        ref={attach}
        {...zoneProps}
        className="panel zone beam-host"
        role="group"
        aria-label="Ungrouped"
        data-active={active || undefined}
        data-over={(isOver && !isSource) || undefined}
      >
        {isOver && !isSource && <BorderBeam />}
        <h2>Ungrouped</h2>
        <ZoneStatus members={members} />
        <ZoneNotes zoneId={UNGROUPED_ZONE} leaving={isLeaving ? 'Ungrouped' : undefined} />
        <MemberList
          label="Ungrouped devices"
          members={members}
          groupId={undefined}
          incoming={incoming}
        />
      </div>
    </section>
  );
}

export function NewGroupZone({
  pending,
  onPending,
}: {
  /** Devices waiting for the new group's name. */
  pending: readonly string[] | undefined;
  onPending: (ids: readonly string[] | undefined) => void;
}) {
  const board = useBoard();
  const { store } = useServices();
  const controller = useDndController();
  const rules = useMoveRules();
  const [name, setName] = useState('');
  const { attach, zoneProps, active, isOver } = useDropZone({
    id: NEW_GROUP_ZONE,
    label: 'New group',
    accepts: (ids) => ids.length > 0 && rules.fresh(ids),
    onDrop: (ids) => board.startGroup(ids),
    describeDrop: () => 'Name the new group. Press Enter to create it, Escape to cancel.',
  });

  const names = (pending ?? []).map((id) => store.getSnapshot().byId[id]?.name ?? 'device');
  const close = () => {
    setName('');
    onPending(undefined);
  };
  const cancel = () => {
    controller.announce(
      `Cancelled. ${names.length === 1 ? names[0] : `${names.length} devices`} not moved.`,
    );
    close();
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    const newGroupName = name.trim();
    if (!newGroupName || !pending) return;
    close();
    void board.move(pending, { newGroupName });
  };

  return (
    <div
      ref={attach}
      {...zoneProps}
      className="panel zone zone--new beam-host"
      role="group"
      aria-label="New group"
      data-active={active || undefined}
      data-over={isOver || undefined}
    >
      {isOver && <BorderBeam />}
      <ZoneNotes zoneId={NEW_GROUP_ZONE} leaving={undefined} />
      {pending ? (
        <form
          className="form"
          aria-label="Name the new group"
          onSubmit={create}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancel();
            }
          }}
        >
          <label className="field">
            <span>Group name</span>
            <input
              autoFocus
              required
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <p className="muted small">With {names.join(', ')}</p>
          <div className="actions">
            <button type="submit" className="btn-primary">
              Create with {names.length === 1 ? '1 device' : `${names.length} devices`}
            </button>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="zone__hint">Drop devices here to start a group</p>
          <CreateGroupForm />
        </>
      )}
    </div>
  );
}
