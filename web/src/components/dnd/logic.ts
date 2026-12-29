// Pure logic of the drag-and-drop engine (docs/design/AIROID_DESIGN.md 19.1-19.3): thresholds,
// zone hit-testing, keyboard zone order, edge auto-scroll and the live-region sentences. No DOM
// writes and no React, so it is unit-tested directly.

/** Mouse and pen: drag starts after the pointer travels this far. */
export const MOVE_THRESHOLD_PX = 4;
/** Touch: drag starts after holding this long... */
export const LONG_PRESS_MS = 250;
/** ...without travelling further than this (more means the user is scrolling). */
export const TOUCH_SLOP_PX = 8;
/** Auto-scroll starts this close to an edge. */
export const EDGE_PX = 48;
/** Fastest auto-scroll, in px per frame. */
export const MAX_SCROLL_STEP = 16;

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const travelled = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);

export const contains = (r: Box, p: Point): boolean =>
  r.right > r.left && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;

/** The zone under the point. Later entries win, so nested or overlapping zones resolve to the top. */
export function zoneAt(point: Point, zones: readonly { id: string; box: Box }[]): string | null {
  for (let i = zones.length - 1; i >= 0; i--) {
    if (contains(zones[i]!.box, point)) return zones[i]!.id;
  }
  return null;
}

/** Keyboard cycling through zones in DOM order, wrapping at both ends. */
export function stepZone(
  order: readonly string[],
  current: string | null,
  delta: 1 | -1,
): string | null {
  if (order.length === 0) return null;
  const at = current === null ? -1 : order.indexOf(current);
  if (at < 0) return delta === 1 ? order[0]! : order[order.length - 1]!;
  return order[(at + delta + order.length) % order.length]!;
}

/** Scroll step for one axis: negative near `start`, positive near `end`, 0 in the middle. */
export function edgeStep(pos: number, start: number, end: number): number {
  const edge = Math.min(EDGE_PX, (end - start) / 3);
  if (edge <= 0) return 0;
  const scale = (depth: number) => Math.ceil(Math.min(1, depth / edge) * MAX_SCROLL_STEP);
  if (pos < start + edge) return -scale(start + edge - pos);
  if (pos > end - edge) return scale(pos - (end - edge));
  return 0;
}

export interface DndMessages {
  pickedUp: (item: string, from: string | undefined, count: number) => string;
  over: (zone: string, count: number | undefined) => string;
  dropped: (item: string, zone: string) => string;
  cancelled: (item: string, from: string | undefined, count: number) => string;
}

export const defaultMessages: DndMessages = {
  pickedUp: (item, from) =>
    `Picked up ${item}. ${from ? `In ${from}. ` : ''}` +
    'Use arrow keys to choose a group, Space to drop, Escape to cancel.',
  over: (zone, count) =>
    count === undefined
      ? `Over ${zone}`
      : `Over ${zone}, ${count} ${count === 1 ? 'device' : 'devices'}`,
  dropped: (item, zone) => `Moved ${item} to ${zone}. Undo available.`,
  cancelled: (item, from, count) =>
    from ? `Cancelled. ${item} ${count === 1 ? 'stays' : 'stay'} in ${from}.` : 'Cancelled.',
};
