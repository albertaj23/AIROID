// True where a 2D canvas exists, so ECharts can draw. Not in jsdom (the unit tests) or very old
// views; those show the real numbers as text instead.
export function canDraw(): boolean {
  if (typeof document === 'undefined' || /jsdom/i.test(navigator.userAgent)) return false;
  try {
    return document.createElement('canvas').getContext('2d') !== null;
  } catch {
    return false;
  }
}
