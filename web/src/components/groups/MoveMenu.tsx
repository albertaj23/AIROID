// The "Move to…" menu of a chip: the alternative to dragging for people who cannot drag (19.3).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useGroups, useServices } from '../../app/hooks';
import { useBoard } from './boardContext';
import { isPendingGroup } from './useMembershipMoves';

export function MoveMenu({
  deviceId,
  deviceName,
  groupId,
  onOpenChange,
  onRename,
}: {
  deviceId: string;
  deviceName: string;
  /** The group the device is in now. */
  groupId: string | undefined;
  onOpenChange: (open: boolean) => void;
  onRename: () => void;
}) {
  const board = useBoard();
  const { store } = useServices();
  const network = store.getSnapshot().byId[deviceId]?.networkId;
  // Only this device's network has places it can go.
  const groups = useGroups().filter((g) => g.networkId === network);
  const [open, setOpenState] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange(next);
  };

  useEffect(() => {
    if (!open) return undefined;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        setOpenState(false);
        onOpenChange(false);
      }
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [open, onOpenChange]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...root.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  };

  const choose = (act: () => void) => () => {
    setOpen(false);
    act();
  };
  const ids = () => board.payloadOf(deviceId);
  const item = (key: string, label: string, act: () => void) => (
    <button key={key} type="button" role="menuitem" tabIndex={-1} onClick={choose(act)}>
      {label}
    </button>
  );

  return (
    <div className="move-menu" ref={root} onKeyDown={onKeyDown} data-dnd-nodrag="">
      <button
        ref={button}
        type="button"
        className="move-menu__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Move ${deviceName} to…`}
        onClick={() => setOpen(!open)}
      >
        Move to…
      </button>
      {open && (
        <div className="move-menu__list" role="menu" aria-label={`Move ${deviceName} to`}>
          {groups
            .filter((g) => g.id !== groupId && !isPendingGroup(g.id))
            .map((g) => item(g.id, g.name, () => void board.move(ids(), g.id)))}
          {groupId !== undefined &&
            item('ungrouped', 'Ungrouped', () => void board.move(ids(), null))}
          {item('new', 'New group…', () => board.startGroup(ids()))}
          {item('rename', 'Rename', onRename)}
        </div>
      )}
    </div>
  );
}
