import {
  useCallback,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { INSTRUCTIONS_ID, useDndController } from './context';
import type { DragSource } from './controller';

export type DraggableOptions = DragSource;

/** Controls inside a draggable that keep their own pointer behaviour. */
const NO_DRAG = 'input, select, textarea, [data-dnd-nodrag]';

export function useDraggable(options: DraggableOptions) {
  const controller = useDndController();
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const element = useRef<HTMLElement | null>(null);
  const attach = useCallback((el: HTMLElement | null) => {
    element.current = el;
  }, []);
  const { id, payload } = options;

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as Element).closest(NO_DRAG)) return;
    controller.pointerDown(e, element.current ?? e.currentTarget, options);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.repeat || (e.key !== ' ' && e.key !== 'Enter')) return;
    if (options.disabled) return;
    e.preventDefault();
    controller.pickUp(options, element.current ?? e.currentTarget);
  };

  return {
    /** Callback ref for the element. */
    attach,
    /** On the whole draggable: pointer dragging. */
    rootProps: {
      onPointerDown,
      // The browser's own drag of links and images would steal the pointer.
      onDragStart: (e: { preventDefault: () => void }) => e.preventDefault(),
      'data-dnd-item': id,
    },
    /** On the focusable handle inside it: keyboard dragging. */
    handleProps: {
      onKeyDown,
      'data-dnd-handle': true,
      'aria-describedby': INSTRUCTIONS_ID,
    },
    isDragging:
      state.phase === 'dragging' &&
      (state.itemId === id || payload.every((p) => state.payload.includes(p))),
    /** True while the ghost is still flying to this item: hide it. */
    isLanding: state.landing.includes(id),
  };
}
