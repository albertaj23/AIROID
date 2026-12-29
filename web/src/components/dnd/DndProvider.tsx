// One drag-and-drop surface: the controller, the ghost layer (a portal on <body>), the polite live
// region and the hidden instructions every drag handle points at. See index.ts for the API.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useMotionPreference } from '../../lib/themeCore';
import '../../styles/dnd.css';
import { DndContext, INSTRUCTIONS_ID } from './context';
import { DndController } from './controller';
import { defaultMessages, type DndMessages } from './logic';

function Ghost({ controller }: { controller: DndController }) {
  const s = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const visible =
    (s.phase === 'dragging' && s.mode === 'pointer') || (s.phase === 'idle' && s.itemId !== null);
  if (!visible) return null;
  return createPortal(
    <div className="dnd-ghost" aria-hidden="true" ref={(el) => controller.setGhost(el)}>
      <div
        className="dnd-ghost__body"
        data-lift={controller.reduced ? undefined : 'true'}
        data-stack={s.payload.length > 1 ? 'true' : undefined}
      >
        {s.preview}
        {s.payload.length > 1 && <span className="dnd-ghost__more">+{s.payload.length - 1}</span>}
      </div>
    </div>,
    document.body,
  );
}

function Live({ controller }: { controller: DndController }) {
  const text = useSyncExternalStore(controller.subscribeLive, controller.getLive);
  return (
    <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-dnd-live="">
      {text}
    </div>
  );
}

export function DndProvider({
  children,
  messages,
}: {
  children: ReactNode;
  /** Replaces some of the announcement sentences. */
  messages?: Partial<DndMessages>;
}) {
  const [controller] = useState(() => new DndController());
  const { reduced } = useMotionPreference();
  useEffect(() => {
    controller.configure(reduced, { ...defaultMessages, ...messages });
  }, [controller, reduced, messages]);
  useEffect(() => () => controller.dispose(), [controller]);
  return (
    <DndContext.Provider value={controller}>
      {children}
      <p id={INSTRUCTIONS_ID} hidden>
        Press Space or Enter to pick up, arrow keys or Tab to choose a group, Space to drop, Escape
        to cancel.
      </p>
      <Live controller={controller} />
      <Ghost controller={controller} />
    </DndContext.Provider>
  );
}
