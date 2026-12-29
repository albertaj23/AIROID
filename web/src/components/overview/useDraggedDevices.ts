// What the Stage needs from a running drag to draw the landing-spot preview (20.1).
import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react';
import { useServices } from '../../app/hooks';
import { useDndController } from '../dnd';

/** Sent to the Stage row when its content changed size in this commit. */
export const RESIZED_EVENT = 'stage-resized';

/** Whether anything is being dragged: neighbours of the landing slot slide only then. */
export function useDragging(): boolean {
  const controller = useDndController();
  return useSyncExternalStore(
    controller.subscribe,
    () => controller.getSnapshot().phase === 'dragging',
  );
}

/** The dragged devices (id and name), for `landingSlot`. */
export function useDraggedDevices() {
  const controller = useDndController();
  const { payload } = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const { store } = useServices();
  return payload.map((id) => ({ id, name: store.getSnapshot().byId[id]?.name ?? 'device' }));
}

/**
 * Has the Stage take its new height in the same commit that opens or closes a slot. Motion measures
 * right after the commit; a height that changed later (ResizeObserver) would make neighbours bounce.
 */
export function useStageResize(
  clusterRef: RefObject<HTMLElement | null>,
  slot: { index: number; more: number } | undefined,
): void {
  const key = slot ? `${slot.index}:${slot.more}` : '';
  useLayoutEffect(() => {
    clusterRef.current?.parentElement?.dispatchEvent(new Event(RESIZED_EVENT));
  }, [clusterRef, key]);
}
