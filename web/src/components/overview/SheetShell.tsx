// The modal chrome of the Focus sheet (docs/design/AIROID_DESIGN.md 9.3, 8.4), shared by the device
// and the group mode: scrim, labelled dialog, focus trap, Escape, inert page, phone drag handle.
import { m, useDragControls, useIsPresent, type PanInfo } from 'motion/react';
import { useEffect, useRef, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import { easings, spring } from '../../lib/motionTokens';
import { lockScroll } from '../../lib/scroll';
import { useMotionPreference } from '../../lib/themeCore';
import { PHONE_QUERY, useMediaQuery } from '../shell/useMediaQuery';

/** Dragging the phone sheet down past this share of its height closes it. */
export const CLOSE_DRAG_SHARE = 0.3;

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** The modal chrome shared by the device and group modes: scrim, dialog rules, handle, Close. */
export function SheetShell({
  titleId,
  dataId,
  onClose,
  children,
}: {
  titleId: string;
  dataId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { reduced } = useMotionPreference();
  const phone = useMediaQuery(PHONE_QUERY);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const controls = useDragControls();

  // The page behind is inert while the sheet is open; focus starts on the close button.
  const closeNow = useRef(onClose);
  useEffect(() => {
    closeNow.current = onClose;
  }, [onClose]);
  // False while the exit animation plays: the page must be usable (and focusable) again by then.
  const present = useIsPresent();
  useEffect(() => {
    if (!present) return undefined;
    const root = document.querySelector('.app-root');
    root?.setAttribute('inert', '');
    const unlock = lockScroll();
    closeRef.current?.focus({ preventScroll: true });
    // On the document, so Escape works wherever focus is (also on the page body after a click).
    const esc = (e: globalThis.KeyboardEvent) => {
      // A dialog opened from the sheet keeps its own Escape.
      if (e.key === 'Escape' && document.querySelectorAll('[aria-modal="true"]').length < 2) {
        closeNow.current();
      }
    };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
      root?.removeAttribute('inert');
      unlock();
    };
  }, [present]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Keys from a dialog portalled out of the sheet bubble here through React: not ours.
    if (e.key !== 'Tab' || !dialogRef.current?.contains(e.target as Node)) return;
    const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0]!;
    const lastEl = items[items.length - 1]!;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !dialogRef.current?.contains(at))) {
      e.preventDefault();
      lastEl.focus();
    } else if (!e.shiftKey && (at === lastEl || !dialogRef.current?.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  }

  function onDragEnd(_: unknown, info: PanInfo) {
    const h = dialogRef.current?.offsetHeight ?? 0;
    if (info.offset.y > h * CLOSE_DRAG_SHARE) onClose();
  }

  // Full motion: Motion animates the scrim, the sheet and the shared Object. Reduced motion: plain
  // elements with a 120 ms CSS fade, no layout animation, no exit to wait for.
  const Box = (reduced ? 'div' : m.div) as unknown as ComponentType<Record<string, unknown>>;
  const phoneEnter = { y: 80, opacity: 0 };
  const deskEnter = { y: 24, scale: 0.96, opacity: 0 };
  const scrimMotion = reduced
    ? {}
    : {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0, transition: { duration: 0.2 } },
        transition: { duration: 0.28 },
      };
  const sheetMotion = reduced
    ? {}
    : {
        initial: phone ? phoneEnter : deskEnter,
        animate: { y: 0, scale: 1, opacity: 1 },
        exit: {
          ...(phone ? phoneEnter : { y: 12, scale: 0.98, opacity: 0 }),
          transition: { duration: 0.2, ease: easings.in }, // exits are shorter than entrances
        },
        transition: spring.gentle,
        drag: phone ? 'y' : false,
        dragListener: false,
        dragControls: controls,
        dragConstraints: { top: 0, bottom: 0 },
        dragElastic: { top: 0, bottom: 0.6 },
        onDragEnd,
      };

  return (
    <Box
      className={reduced ? 'focus-scrim focus--plain' : 'focus-scrim'}
      {...scrimMotion}
      onPointerDown={(e: React.PointerEvent) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Box
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="focus-sheet"
        data-focus-sheet={dataId}
        onKeyDown={onKeyDown}
        {...sheetMotion}
      >
        <div
          className="focus__handle"
          aria-hidden="true"
          onPointerDown={(e) => phone && !reduced && controls.start(e)}
        >
          <span />
        </div>
        <button ref={closeRef} type="button" className="focus__close" onClick={onClose}>
          Close
        </button>
        {children}
      </Box>
    </Box>
  );
}
