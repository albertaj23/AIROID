import { createContext, useContext } from 'react';
import type { DndController } from './controller';

export const DndContext = createContext<DndController | null>(null);
export const INSTRUCTIONS_ID = 'dnd-instructions';

export function useDndController(): DndController {
  const c = useContext(DndContext);
  if (!c) throw new Error('drag-and-drop hooks must be used inside <DndProvider>');
  return c;
}
