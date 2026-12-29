// "Previous" and "Next" device in the same group (design 22.2), also with [ and ]. The order is the
// one the Stage draws: by name within the group, devices without a group together.
import { useIsPresent } from 'motion/react';
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { useDevices, useGroups } from '../../app/hooks';
import { buildClusters } from '../overview/clusterLayout';
import { turnOf, type PageTurnState } from './pageTurn';

/** Anywhere a bracket is text being typed, or a choice being made by typing. */
const TYPING =
  'textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
  'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]), ' +
  '[role="textbox"], [role="combobox"], [role="listbox"]';

export function DevicePager({ deviceId }: { deviceId: string }) {
  const devices = useDevices();
  const groups = useGroups();
  const navigate = useNavigate();
  const location = useLocation();
  const type = useNavigationType();
  // The outgoing page stays mounted while it fades: it must not take the next key press.
  const present = useIsPresent();
  const prevRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const cluster = buildClusters(devices, groups).find((c) =>
    c.devices.some((d) => d.id === deviceId),
  );
  const list = cluster?.devices ?? [];
  const at = list.findIndex((d) => d.id === deviceId);
  const prev = list[at - 1];
  const next = list[at + 1];
  const prevId = prev?.id;
  const nextId = next?.id;

  const go = useCallback(
    (turn: -1 | 1, byButton = false) => {
      const id = turn < 0 ? prevId : nextId;
      if (!id) return;
      const state: PageTurnState & { pager?: boolean } = { turn, ...(byButton && { pager: true }) };
      void navigate(`/devices/${id}`, { state });
    },
    [navigate, prevId, nextId],
  );

  useEffect(() => {
    if (!present) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '[' && e.key !== ']') return;
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)
        return;
      if (e.target instanceof Element && e.target.closest(TYPING)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      go(e.key === '[' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [present, go]);

  // Turning with a button keeps the keyboard on it, on the new page.
  const byButton =
    type === 'PUSH' && (location.state as { pager?: boolean } | null)?.pager === true;
  const turned = turnOf(location.state);
  useEffect(() => {
    if (!byButton) return;
    const [same, other] = turned < 0 ? [prevRef, nextRef] : [nextRef, prevRef];
    const target = same.current?.disabled ? other.current : same.current;
    target?.focus({ preventScroll: true });
  }, [byButton, turned]);

  if (list.length < 2 || at < 0) return null;
  return (
    <nav className="pager" aria-label={`Devices in ${cluster!.name}`}>
      <button
        ref={prevRef}
        type="button"
        disabled={!prev}
        aria-label={prev ? `Previous device: ${prev.name}` : 'Previous device'}
        aria-keyshortcuts="["
        onClick={() => go(-1, true)}
      >
        Previous
      </button>
      <span className="pager__at muted">
        {at + 1} of {list.length}
      </span>
      <button
        ref={nextRef}
        type="button"
        disabled={!next}
        aria-label={next ? `Next device: ${next.name}` : 'Next device'}
        aria-keyshortcuts="]"
        onClick={() => go(1, true)}
      >
        Next
      </button>
    </nav>
  );
}
