// A sideways turn between the devices of a group travels in the history entry, so RouteTransition
// knows which way to slide: -1 to the previous device, 1 to the next.
export interface PageTurnState {
  turn: -1 | 1;
}

export function turnOf(state: unknown): -1 | 0 | 1 {
  const turn = (state as Partial<PageTurnState> | null)?.turn;
  return turn === 1 || turn === -1 ? turn : 0;
}
