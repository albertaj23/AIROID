// Motion presets and timing tokens (docs/design/AIROID_DESIGN.md 7.1 and 7.2). Mirrors the CSS
// custom properties in styles/tokens.css; components never write raw durations or easings.
export const spring = {
  snappy: { type: 'spring', stiffness: 420, damping: 32 }, // toggles, chips
  soft: { type: 'spring', stiffness: 170, damping: 26 }, // layout moves, Iris docking
  gentle: { type: 'spring', stiffness: 90, damping: 20 }, // big sheets
} as const;

/** Durations in milliseconds (--d-*). */
export const durations = {
  instant: 80,
  quick: 160,
  base: 280,
  slow: 520,
  scene: 900,
} as const;

/** Cubic-bezier control points (--ease-*), as accepted by Motion and Anime.js. */
export const easings = {
  out: [0.16, 1, 0.3, 1],
  inOut: [0.65, 0, 0.35, 1],
  in: [0.5, 0, 0.75, 0],
} as const;

export const fadeUp = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
  transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] },
} as const;
