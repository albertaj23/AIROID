// What the chips and zones of the Groups board share: the selection and the moves.
import { createContext, useContext } from 'react';
import type { MoveTarget } from './useMembershipMoves';

export const UNGROUPED_ZONE = 'zone-ungrouped';
export const NEW_GROUP_ZONE = 'zone-new-group';

export interface ZoneError {
  zoneId: string;
  deviceIds: readonly string[];
  message: string;
}

export interface Board {
  selected: ReadonlySet<string>;
  /** Shift extends from the last chip picked; otherwise the chip is toggled. */
  select: (deviceId: string, range: boolean) => void;
  /** The devices a gesture on this chip carries: the whole selection when it is part of it. */
  payloadOf: (deviceId: string) => string[];
  move: (deviceIds: readonly string[], to: MoveTarget) => Promise<void>;
  /** Ask for a name, then create a group with these devices. */
  startGroup: (deviceIds: readonly string[]) => void;
  error: ZoneError | undefined;
  /** The chip whose name is being edited. */
  renaming: string | undefined;
  rename: (deviceId: string | undefined) => void;
}

export const BoardContext = createContext<Board | null>(null);

export function useBoard(): Board {
  const b = useContext(BoardContext);
  if (!b) throw new Error('board components must be inside <GroupsBoard>');
  return b;
}
