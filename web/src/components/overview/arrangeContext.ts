// What the Stage's clusters and Objects share while arranging (docs/design/AIROID_DESIGN.md 19.4).
import { createContext, useContext, type KeyboardEvent } from 'react';
import type { MoveTarget } from '../groups/useMembershipMoves';

/** Zone id of the "New group" cluster (never a group id). */
export const NEW_GROUP_ID = 'new-group';

export interface ArrangeError {
  /** The cluster the drop was on. */
  zoneId: string;
  deviceIds: readonly string[];
  message: string;
}

export interface Arrange {
  on: boolean;
  toggle: () => void;
  exit: () => void;
  /** `A` while focus is inside the Stage. */
  shortcut: (e: KeyboardEvent<HTMLElement>) => void;
  selected: ReadonlySet<string>;
  /** Shift extends from the last Object picked; otherwise it is toggled. */
  select: (deviceId: string, range: boolean) => void;
  /** The devices a gesture on this Object carries: the whole selection when it is part of it. */
  payloadOf: (deviceId: string) => string[];
  move: (deviceIds: readonly string[], to: MoveTarget) => Promise<void>;
  /** Devices waiting for the new group's name. */
  pending: readonly string[] | undefined;
  setPending: (ids: readonly string[] | undefined) => void;
  error: ArrangeError | undefined;
  /** The Object whose name is being edited. */
  renaming: string | undefined;
  rename: (deviceId: string | undefined) => void;
}

export const ArrangeContext = createContext<Arrange | null>(null);

export function useArrange(): Arrange {
  const a = useContext(ArrangeContext);
  if (!a) throw new Error('Stage parts must be inside <ArrangeProvider>');
  return a;
}
