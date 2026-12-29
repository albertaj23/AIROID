// Arrange mode (19.4): selection, moves and the ways out. Sits inside the Overview's DndProvider.
// The moves themselves (optimistic, rollback, Undo toast) are the Groups board's hook.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useDeviceSelection } from '../../app/deviceSelection';
import { useCanManageAny } from '../../app/hooks';
import { useDndController } from '../dnd';
import { useMembershipMoves, type MoveTarget } from '../groups/useMembershipMoves';
import { ArrangeContext, NEW_GROUP_ID, type Arrange, type ArrangeError } from './arrangeContext';
import { UNGROUPED_ID, type Cluster } from './clusterLayout';
import { useSelectionShortcuts } from './useSelectionShortcuts';

const TEXT_ENTRY = 'input:not([type="checkbox"]), textarea, select, [contenteditable="true"]';

const focusLost = () => !document.activeElement || document.activeElement === document.body;

export function ArrangeProvider({
  on,
  onChange,
  clusters,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  /** The clusters as drawn: their order is the order of a selection and of Shift ranges. */
  clusters: readonly Cluster[];
  children: ReactNode;
}) {
  const controller = useDndController();
  const admin = useCanManageAny();
  const { move: moveDevices } = useMembershipMoves();
  const { selected, renaming, selection } = useDeviceSelection();
  const navigate = useNavigate();
  // Declared before the Escape-leaves listener below: Escape clears the selection first.
  const shortcuts = useSelectionShortcuts({
    selection,
    enabled: on,
    root: () => document.querySelector('.stage'),
    open: (id) => void navigate(`/devices/${id}`),
  });
  const [pending, setPending] = useState<readonly string[] | undefined>(undefined);
  const [error, setError] = useState<ArrangeError | undefined>(undefined);
  const order = clusters.flatMap((c) => c.devices.map((d) => d.id));

  const reset = () => {
    selection.clear();
    selection.rename(undefined);
    setPending(undefined);
    setError(undefined);
  };
  const exit = () => {
    reset();
    onChange(false);
    // The control that had focus (Done, a checkbox) may be gone: hand it to the toggle.
    window.setTimeout(() => {
      if (focusLost()) document.querySelector<HTMLElement>('[data-arrange-toggle]')?.focus();
    });
  };
  const toggle = () => {
    if (on) exit();
    else {
      reset();
      onChange(true);
    }
  };

  // Escape leaves the mode. While dragging, the engine takes the key before it gets here; the name
  // form and dialogs keep their own Escape.
  const exitRef = useRef(exit);
  useEffect(() => {
    exitRef.current = exit;
  });
  useEffect(() => {
    if (!on) return undefined;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      exitRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [on]);

  const move = async (ids: readonly string[], to: MoveTarget) => {
    setError(undefined);
    selection.clear();
    const { moved, error: message } = await moveDevices(ids, to);
    // The new group's cluster is drawn afresh once the hub names it: keep the keyboard's place.
    if (to !== null && typeof to === 'object') {
      window.setTimeout(() => {
        if (!focusLost()) return;
        document
          .querySelector<HTMLElement>(`[data-dnd-item="${ids[0]}"] [data-dnd-handle]`)
          ?.focus();
      });
    }
    if (message === undefined) return;
    const done = new Set(moved.map((x) => x.deviceId));
    setError({
      zoneId: to === null ? UNGROUPED_ID : typeof to === 'string' ? to : NEW_GROUP_ID,
      deviceIds: ids.filter((id) => !done.has(id)),
      message,
    });
  };

  const value: Arrange = {
    on,
    toggle,
    exit,
    shortcut: (e: KeyboardEvent<HTMLElement>) => {
      if (!admin || e.key.toLowerCase() !== 'a' || e.ctrlKey || e.metaKey || e.altKey || e.repeat)
        return;
      const target = e.target as Element;
      if (!e.currentTarget.contains(target) || target.closest(TEXT_ENTRY)) return;
      if (controller.getSnapshot().phase === 'dragging' || order.length === 0) return;
      e.preventDefault();
      toggle();
    },
    selected,
    select: (id, range) => selection.select(id, range, order),
    renaming,
    rename: selection.rename,
    payloadOf: (id) => (selected.has(id) ? order.filter((x) => selected.has(x)) : [id]),
    move,
    pending,
    setPending: (ids) => {
      setError(undefined);
      selection.clear();
      setPending(ids);
    },
    error,
  };

  return (
    <ArrangeContext.Provider value={value}>
      {children}
      {shortcuts}
    </ArrangeContext.Provider>
  );
}
