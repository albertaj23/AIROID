// The one selection model of the three device surfaces (Groups board, explorer grid, Arrange mode):
// which devices are marked, and which one is being renamed in place. A small external store, so the
// explorer's cards (which share no React parent with their keyboard host) can use it too.
import { useState, useSyncExternalStore } from 'react';

export interface SelectionState {
  selected: ReadonlySet<string>;
  /** The device whose name is an input right now. */
  renaming: string | undefined;
}

export interface Selection {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => SelectionState;
  /** Shift extends from the last one picked (in `order`); otherwise `id` is toggled. */
  select: (id: string, range: boolean, order: readonly string[]) => void;
  /** Selects exactly these; the first one becomes the anchor of the next range. */
  replace: (ids: readonly string[]) => void;
  /** Selects everything from the anchor to `id`, and nothing else. */
  extendTo: (id: string, order: readonly string[]) => void;
  remove: (ids: readonly string[]) => void;
  clear: () => void;
  rename: (id: string | undefined) => void;
}

export function createSelection(): Selection {
  let state: SelectionState = { selected: new Set(), renaming: undefined };
  let anchor: string | undefined;
  const listeners = new Set<() => void>();
  const set = (next: Partial<SelectionState>) => {
    state = { ...state, ...next };
    for (const l of listeners) l();
  };
  const span = (id: string, order: readonly string[]): readonly string[] | undefined => {
    const from = anchor === undefined ? -1 : order.indexOf(anchor);
    const to = order.indexOf(id);
    if (from < 0 || to < 0) return undefined;
    return order.slice(Math.min(from, to), Math.max(from, to) + 1);
  };
  return {
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => state,
    select: (id, range, order) => {
      const next = new Set(state.selected);
      const picked = range ? span(id, order) : undefined;
      if (picked) for (const x of picked) next.add(x);
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      anchor = id;
      set({ selected: next });
    },
    replace: (ids) => {
      anchor = ids[0];
      set({ selected: new Set(ids) });
    },
    extendTo: (id, order) => {
      const picked = span(id, order);
      if (!picked) anchor = id;
      set({ selected: new Set(picked ?? [id]) });
    },
    remove: (ids) => {
      if (!ids.some((id) => state.selected.has(id))) return;
      const next = new Set(state.selected);
      for (const id of ids) next.delete(id);
      set({ selected: next });
    },
    clear: () => {
      anchor = undefined;
      if (state.selected.size > 0) set({ selected: new Set() });
    },
    rename: (renaming) => {
      if (renaming !== state.renaming) set({ renaming });
    },
  };
}

export function useSelectionState(selection: Selection): SelectionState {
  return useSyncExternalStore(selection.subscribe, selection.getSnapshot, selection.getSnapshot);
}

/** A selection owned by the calling component. */
export function useDeviceSelection(): SelectionState & { selection: Selection } {
  const [selection] = useState(createSelection);
  return { ...useSelectionState(selection), selection };
}
