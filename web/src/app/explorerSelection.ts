// The explorer grid's selection. Its cards are drawn by the Overview page and its keyboard host
// (components/overview/ExplorerSelection) sits beside them, so the store lives here. Cards only
// become selectable while a host is mounted.
import { useEffect, useSyncExternalStore, type MouseEvent } from 'react';
import { createSelection, useSelectionState } from './deviceSelection';

export const explorerSelection = createSelection();

let hosts = 0;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const hosted = () => hosts > 0;

export function useHostExplorerSelection(): void {
  useEffect(() => {
    hosts += 1;
    for (const l of listeners) l();
    return () => {
      hosts -= 1;
      explorerSelection.clear();
      explorerSelection.rename(undefined);
      for (const l of listeners) l();
    };
  }, []);
}

/** What one explorer card needs to take part in the selection. */
export function useExplorerSelectable(id: string) {
  const selectable = useSyncExternalStore(subscribe, hosted, hosted);
  const { selected, renaming } = useSelectionState(explorerSelection);
  // A card that is filtered away leaves the selection: Delete only ever acts on what is shown.
  useEffect(
    () => () => {
      explorerSelection.remove([id]);
    },
    [id],
  );
  const order = () =>
    [...document.querySelectorAll('#devices [data-select-id]')].map((el) =>
      el.getAttribute('data-select-id')!,
    );
  return {
    selectable,
    selected: selectable && selected.has(id),
    renaming: selectable && renaming === id,
    toggle: (range: boolean) => explorerSelection.select(id, range, order()),
    rootProps: selectable
      ? {
          'data-select-id': id,
          'data-selected': selected.has(id) || undefined,
          onClickCapture: (e: MouseEvent) => {
            if (!(e.shiftKey || e.metaKey || e.ctrlKey)) return;
            if ((e.target as Element).closest('input')) return;
            e.preventDefault();
            e.stopPropagation();
            explorerSelection.select(id, e.shiftKey, order());
          },
        }
      : {},
  };
}
