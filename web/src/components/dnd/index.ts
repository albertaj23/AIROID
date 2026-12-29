// Drag-and-drop engine (docs/design/AIROID_DESIGN.md 19.1-19.3, ADR-0012). No dependency beyond
// React and Motion: pointer events (mouse, pen; touch after a 250 ms long press), a keyboard
// controller, a polite live region and a ghost layer. Used by the Groups board and, read-only, by
// Overview Arrange mode (UI4-02).
//
//   <DndProvider messages?>                  one per surface; drags never cross providers.
//
//   const { attach, rootProps, handleProps, isDragging, isLanding } = useDraggable({
//     id,           the item's id. Make it the device id: after a drop the ghost flies to the
//                   element with data-dnd-item={id} inside the target zone (else to the zone).
//     payload,      device ids carried (several when a selection is dragged).
//     label,        spoken name ("Hall light", "3 devices").
//     preview?,     what the ghost shows; "+n" is added for several.
//     disabled?,
//   });                       (destructure: the React compiler lint treats `attach` as a ref)
//   <li ref={attach} {...rootProps}>                  pointer dragging (inputs and
//     <button {...handleProps}>…</button>             [data-dnd-nodrag] keep their clicks)
//   </li>                                             keyboard: Space/Enter picks up, arrows/Tab
//                                                     cycle zones in DOM order, Space drops,
//                                                     Escape cancels.
//   isDragging    draw the placeholder.     isLanding  hide: the ghost is still flying here.
//
//   const { attach, zoneProps, active, isOver, isSource, isLeaving } =
//     useDropZone({ id, label, count?, accepts(payload), onDrop(payload), describeDrop? });
//   <div ref={attach} {...zoneProps}>
//     active: could drop here now.
//
// onDrop is only called when accepts(payload) is true. A drop outside every zone, on the origin
// (unless it accepts) or Escape cancels and flies the ghost back. Long scrollable areas inside a
// zone can opt into auto-scroll with data-dnd-scroll. Reduced motion (app setting or OS): no lift
// and no flight. Pure logic is in logic.ts.
export { DndProvider } from './DndProvider';
export { useDraggable, type DraggableOptions } from './useDraggable';
export { useDropZone, type DropZoneOptions } from './useDropZone';
export { defaultMessages, type DndMessages } from './logic';
/** Drag state and announcements for surfaces that need more than the two hooks (board, Arrange). */
export { useDndController } from './context';
