// Focus handling for the small modal dialogs (confirm, share link, edit email): Tab and
// Shift+Tab cycle inside the dialog, Escape asks it to close, and on close focus goes back to
// whatever had it before the dialog opened (docs/design/AIROID_DESIGN.md 13).
import { useEffect, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * The last element that had focus before the current one. A dialog usually opens after the button
 * that asked for it has been disabled (a pending mutation), which drops focus to <body>, so
 * "what had focus when the dialog mounted" is not enough.
 */
let current: Element | null = null;
let previous: Element | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (e) => {
      if (e.target !== current) {
        previous = current;
        current = e.target as Element | null;
      }
    },
    true,
  );
}

export function useModalFocus(ref: RefObject<HTMLElement | null>, onEscape?: () => void): void {
  useEffect(() => {
    const active = document.activeElement;
    const box = ref.current;
    // Focus dropped to <body> (the opener got disabled): the opener is the last element that had
    // focus — unless the dialog already focused something inside itself (autoFocus fires before
    // effects), in which case it is the one before that. Picking `previous` unconditionally sent
    // focus to the wrong element whenever the dialog focused itself later (UI2-09 flake).
    const lastOutside = current && !box?.contains(current) ? current : previous;
    const opener = (
      active && active !== document.body && !box?.contains(active) ? active : lastOutside
    ) as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      const box = ref.current;
      if (!box) return;
      if (e.key === 'Escape' && onEscape) {
        onEscape();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const at = document.activeElement;
      const inside = box.contains(at);
      if (e.shiftKey && (at === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && opener.isConnected) opener.focus();
    };
    // The handler reads onEscape through the latest render; the effect runs once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);
}
