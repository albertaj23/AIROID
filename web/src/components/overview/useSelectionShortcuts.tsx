// Keyboard selection for one device surface. Items are the elements with `data-select-id` under the
// surface's root, in DOM order; a zone is a group, cluster or section. Nothing fires while typing,
// behind a dialog, or for a key another control already used (drag, menus, the rename field).
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useCanManageAny, useManagePredicate, useServices } from '../../app/hooks';
import { useSelectionState, type Selection } from '../../app/deviceSelection';
import { lazyWithRetry } from '../../lib/lazyRetry';
import type { UiDevice } from '../../api/tolerant';

// Both dialogs are fetched when first asked for: the Overview's first load stays lean.
const DeleteDevicesDialog = lazyWithRetry(
  () => import('./DeleteDevicesDialog'),
  (m) => m.DeleteDevicesDialog,
);
const ShortcutsHelp = lazyWithRetry(
  () => import('./ShortcutsHelp'),
  (m) => m.ShortcutsHelp,
);

const TEXT_ENTRY =
  'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]';
const ZONE = '.zone, .cluster, .device-section';
const CONTROL = 'a, button, input, label, select, summary, [role="menu"], [data-dnd-nodrag]';

const idOf = (el: Element) => el.getAttribute('data-select-id')!;
const itemsIn = (el: Element) => [...el.querySelectorAll<HTMLElement>('[data-select-id]')];

/** The neighbour an arrow key leads to. Up and Down look for the nearest row. */
function neighbour(items: HTMLElement[], at: number, key: string): HTMLElement | undefined {
  if (key === 'ArrowLeft') return items[at - 1];
  if (key === 'ArrowRight') return items[at + 1];
  const down = key === 'ArrowDown';
  const from = items[at]!.getBoundingClientRect();
  if (from.height === 0) return items[at + (down ? 1 : -1)];
  let best: HTMLElement | undefined;
  let score = Infinity;
  for (const item of items) {
    const r = item.getBoundingClientRect();
    const dy = down ? r.top - from.top : from.top - r.top;
    if (dy < from.height / 2) continue;
    const s = dy * 4 + Math.abs(r.left - from.left);
    if (s < score) [best, score] = [item, s];
  }
  return best;
}

export function useSelectionShortcuts({
  selection,
  root,
  enabled = true,
  open,
}: {
  selection: Selection;
  root: () => Element | null;
  enabled?: boolean;
  open: (deviceId: string) => void;
}): ReactNode {
  const { store } = useServices();
  // Rename and delete are management (ADR-0015); selecting and opening are for everyone.
  const manage = useCanManageAny();
  const canManage = useManagePredicate();
  const { selected } = useSelectionState(selection);
  const [doomed, setDoomed] = useState<readonly UiDevice[] | undefined>(undefined);
  const [help, setHelp] = useState(false);
  const [message, setMessage] = useState('');

  // Adjusted while rendering: the count's sentence follows the selection, and another message
  // (see F2) can replace it until the count next changes.
  const count = selected.size;
  const [counted, setCounted] = useState(0);
  if (count !== counted) {
    setCounted(count);
    const what = count === 1 ? '1 device' : `${count} devices`;
    setMessage(count > 0 ? `${what} selected` : 'Selection cleared');
  }

  const onKey = (e: KeyboardEvent) => {
    if (!enabled || e.defaultPrevented || e.altKey) return;
    const target = e.target as Element;
    const scope = root();
    if (!scope || target.closest(TEXT_ENTRY)) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      setHelp(true);
      return;
    }
    // Inside the surface, or nowhere in particular (a click on plain ground).
    if (!scope.contains(target) && target !== document.body) return;
    const items = itemsIn(scope);
    const order = items.map(idOf);
    const item = scope.contains(target) ? target.closest<HTMLElement>('[data-select-id]') : null;
    const { selected: now } = selection.getSnapshot();
    const marked = order.filter((id) => now.has(id));
    const current = item ? idOf(item) : undefined;
    const meta = e.ctrlKey || e.metaKey;

    if (e.key === 'Escape') {
      if (marked.length === 0) return;
      e.preventDefault();
      selection.clear();
    } else if (meta && e.key.toLowerCase() === 'a') {
      const zone = scope.contains(target) ? target.closest(ZONE) : null;
      if (!zone) return;
      e.preventDefault();
      selection.replace(itemsIn(zone).map(idOf));
    } else if (manage && (e.key === 'Delete' || e.key === 'Backspace')) {
      const ids = marked.length > 0 ? marked : current ? [current] : [];
      const { byId } = store.getSnapshot();
      // Only what this account administers: the rest of a selection is left alone.
      const targets = ids.flatMap((id) => byId[id] ?? []).filter((d) => canManage(d.networkId));
      if (targets.length === 0 || e.repeat) return;
      e.preventDefault();
      setDoomed(targets);
    } else if (manage && e.key === 'F2') {
      const id = marked.length === 1 ? marked[0] : marked.length === 0 ? current : undefined;
      if (id && canManage(store.getSnapshot().byId[id]?.networkId)) {
        e.preventDefault();
        selection.rename(id);
      } else if (marked.length > 1) setMessage('Select one device to rename');
    } else if (e.key === 'Enter') {
      // Links, buttons and drag handles keep their own Enter.
      // Not on a repeat: a held Enter that confirmed a dialog must not open what gets focus next.
      if (!current || e.repeat || !target.matches('input[type="checkbox"]')) return;
      e.preventDefault();
      open(current);
    } else if (e.key.startsWith('Arrow') && item) {
      if (target.closest('[role="menu"], [role="slider"], [aria-haspopup="menu"]')) return;
      const next = neighbour(items, items.indexOf(item), e.key);
      e.preventDefault();
      if (!next) return;
      const handle = target.matches('[data-dnd-handle]');
      next
        .querySelector<HTMLElement>(handle ? '[data-dnd-handle]' : 'input[type="checkbox"]')
        ?.focus();
      if (e.shiftKey) {
        if (!now.has(current!)) selection.replace([current!]);
        selection.extendTo(idOf(next), order);
      } else if (!meta) selection.replace([idOf(next)]);
    }
  };

  const onClick = (e: MouseEvent) => {
    if (!enabled || e.defaultPrevented || e.shiftKey || e.metaKey || e.ctrlKey) return;
    const target = e.target as Element;
    const item = target.closest<HTMLElement>('[data-select-id]');
    if (!item || !root()?.contains(item)) return;
    const control = target.closest(CONTROL);
    if (control && item.contains(control) && !control.hasAttribute('data-select-surface')) return;
    selection.replace([idOf(item)]);
    if (!control) {
      item.querySelector<HTMLElement>('input[type="checkbox"]')?.focus({ preventScroll: true });
    }
  };

  // One listener each for the surface's whole life: the registration order is what lets Escape
  // clear the selection before Arrange mode takes the next one to leave.
  const handlers = useRef({ onKey, onClick });
  useEffect(() => {
    handlers.current = { onKey, onClick };
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => handlers.current.onKey(e);
    const click = (e: MouseEvent) => handlers.current.onClick(e);
    document.addEventListener('keydown', key);
    document.addEventListener('click', click);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('click', click);
    };
  }, []);

  return (
    <>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-selection-live="">
        {message}
      </div>
      <Suspense fallback={null}>
        {help && <ShortcutsHelp manage={manage} onClose={() => setHelp(false)} />}
        {manage && doomed && (
          <DeleteDevicesDialog
            targets={doomed}
            onDeleted={selection.remove}
            onClose={() => {
              setDoomed(undefined);
              // The opener may be gone with its device: keep the keyboard on the surface.
              window.setTimeout(() => {
                if (document.activeElement && document.activeElement !== document.body) return;
                root()?.querySelector<HTMLElement>('[data-select-id] input')?.focus();
              });
            }}
          />
        )}
      </Suspense>
    </>
  );
}
