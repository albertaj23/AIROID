// `?focus=<deviceId>` state for the Focus sheet (docs/design/AIROID_DESIGN.md 9.3). Opening pushes a
// history entry, so Back closes the sheet; a sheet that was opened from a shared link has nothing
// to go back to, so closing it just removes the parameter. Focus returns to whatever opened it.
// A group is `?focus=group:<id>`; tapping a member there switches (replaces) to `?focus=<device>&from=<group>`,
// which shows a back arrow to the group and keeps the one history entry the sheet pushed.

export const GROUP_PREFIX = 'group:';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { scrollToY } from '../../lib/scroll';

const STATE_FLAG = 'overviewFocus';

export function useFocusSheet() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const focusId = params.get('focus');
  const groupFocusId = focusId?.startsWith(GROUP_PREFIX)
    ? focusId.slice(GROUP_PREFIX.length)
    : null;
  const fromGroupId = params.get('from');
  const openerKey = useRef<string | undefined>(undefined);
  // The shell sends every new history entry to the top of the page; opening or closing the sheet
  // must not move the page (the Dock would vanish under the user), so the position is put back.
  const keepY = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const y = keepY.current;
    keepY.current = undefined;
    if (y !== undefined) scrollToY(y, { smooth: false });
  }, [location.key]);
  const openedId = useRef<string | null>(null);

  const open = useCallback(
    (id: string, key: string) => {
      openerKey.current = key;
      keepY.current = window.scrollY;
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('focus', id);
          next.delete('from');
          return next;
        },
        { state: { [STATE_FLAG]: true } },
      );
    },
    [setParams],
  );

  const pushed = (location.state as Record<string, unknown> | null)?.[STATE_FLAG] === true;
  const close = useCallback(() => {
    keepY.current = window.scrollY;
    if (pushed) {
      void navigate(-1);
      return;
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('focus');
        next.delete('from');
        return next;
      },
      { replace: true },
    );
  }, [navigate, pushed, setParams]);

  /** Group sheet -> member device (replaces the entry: Close still needs just one Back). */
  const openMember = useCallback(
    (deviceId: string, groupId: string) => {
      keepY.current = window.scrollY;
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('focus', deviceId);
          next.set('from', groupId);
          return next;
        },
        { replace: true, state: location.state },
      );
    },
    [location.state, setParams],
  );

  /** Device sheet -> the group it was reached from. */
  const backToGroup = useCallback(
    (groupId: string) => {
      keepY.current = window.scrollY;
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('focus', `${GROUP_PREFIX}${groupId}`);
          next.delete('from');
          return next;
        },
        { replace: true, state: location.state },
      );
    },
    [location.state, setParams],
  );

  /** Drops a `?focus=` that names no device (deleted, or a bad link). */
  const clear = useCallback(() => {
    keepY.current = window.scrollY;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('focus');
        next.delete('from');
        return next;
      },
      { replace: true },
    );
  }, [setParams]);

  // When the sheet closes, focus goes back to the element that opened it (it stays mounted under
  // the sheet); if that one is gone (the Stage became the Dock), to the same device's other twin.
  useEffect(() => {
    const was = openedId.current;
    openedId.current = focusId;
    if (focusId !== null || was === null) return;
    const key = openerKey.current;
    const same = was.startsWith(GROUP_PREFIX)
      ? `[data-focus-gid="${was.slice(GROUP_PREFIX.length)}"]`
      : `[data-focus-id="${was}"]`;
    const target =
      (key ? document.querySelector<HTMLElement>(`[data-focus-key="${key}"]`) : null) ??
      document.querySelector<HTMLElement>(same);
    if (!target) return undefined;
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return undefined;
    // The page may still be inert for this commit (the sheet's exit has just started): try again.
    const raf = requestAnimationFrame(() => target.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, [focusId]);

  return { focusId, groupFocusId, fromGroupId, open, openMember, backToGroup, close, clear };
}
