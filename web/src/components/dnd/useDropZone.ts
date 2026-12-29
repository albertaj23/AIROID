import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useDndController } from './context';
import type { ZoneOptions } from './controller';

export type DropZoneOptions = ZoneOptions;

export function useDropZone(options: DropZoneOptions) {
  const controller = useDndController();
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const element = useRef<HTMLElement | null>(null);
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  useLayoutEffect(
    () =>
      controller.registerZone(options.id, {
        element: () => element.current,
        options: () => latest.current,
      }),
    [controller, options.id],
  );
  const attach = useCallback((el: HTMLElement | null) => {
    element.current = el;
  }, []);

  const dragging = state.phase === 'dragging';
  const active = dragging && options.accepts([...state.payload]);
  const isSource = dragging && state.originId === options.id;
  return {
    /** Callback ref for the element. */
    attach,
    zoneProps: { 'data-dnd-zone': options.id },
    /** Something is being dragged that this zone would take. */
    active,
    /** ...and it is over this zone now. */
    isOver: dragging && state.overId === options.id && (active || isSource),
    /** The drag started here. */
    isSource,
    /** The drag started here and is now over another zone ("Leaving Kitchen"). */
    isLeaving: isSource && state.overId !== null && state.overId !== options.id,
  };
}
