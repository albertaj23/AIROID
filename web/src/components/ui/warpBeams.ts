// Deterministic beam layout of the warp planes (token colours, no randomness).
export const MAX_BEAMS = 3;
export const PLANES = ['top', 'right', 'bottom', 'left'] as const;
const COLORS = ['var(--ember)', 'var(--phosphor)', 'var(--saffron)', 'var(--sky)'] as const;

export function beamsFor(plane: number, perSide: number, beamSize: number) {
  const n = Math.max(1, Math.min(MAX_BEAMS, perSide));
  const cells = Math.floor(100 / beamSize);
  return Array.from({ length: n }, (_, i) => {
    const k = plane * MAX_BEAMS + i;
    return {
      x: Math.floor((i * cells) / n + (plane % 2)) * beamSize,
      color: COLORS[(k * 3 + plane) % COLORS.length]!,
      // Negative delays: the beams are already on their way at the first frame.
      delay: -(((k * 37) % 24) / 10),
      ratio: 1 + ((k * 7) % 8),
    };
  });
}
