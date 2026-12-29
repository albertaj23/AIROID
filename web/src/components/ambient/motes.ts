// Pure mote maths for the Field (docs/design/AIROID_DESIGN.md 5.1, 5.3). No DOM, no Math.random:
// the random source is injected, so tests can pass a seeded one.

export interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /** 0 = text-muted, 1 = phosphor, 2 = ember. */
  tone: 0 | 1 | 2;
}

export const LINK_DISTANCE = 110;
export const LINK_MAX_ALPHA = 0.16;
export const POINTER_RADIUS = 140;
export const POINTER_MAX_SPEED = 30;
export const MIN_COUNT = 40;
export const MAX_COUNT = 140;

/** clamp(40, viewportArea / 14000 * density, 140), halved on weak machines (<= 4 cores). */
export function moteCount(w: number, h: number, cores: number, density = 1): number {
  const base = Math.min(
    MAX_COUNT,
    Math.max(MIN_COUNT, Math.floor(Math.floor((w * h) / 14000) * density)),
  );
  return cores > 0 && cores <= 4 ? Math.floor(base / 2) : base;
}

export function createMotes(w: number, h: number, count: number, rand: () => number): Mote[] {
  const out: Mote[] = [];
  for (let i = 0; i < count; i++) {
    const angle = rand() * Math.PI * 2;
    const speed = 4 + rand() * 10; // 4-14 px/s
    const t = rand();
    out.push({
      x: rand() * w,
      y: rand() * h,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: 0.6 + rand() * 1.2,
      tone: t < 0.85 ? 0 : t < 0.95 ? 1 : 2,
    });
  }
  return out;
}

const wrap = (v: number, max: number): number => {
  if (v >= 0 && v < max) return v;
  const r = v % max;
  return r < 0 ? r + max : r;
};

/**
 * Moves the motes in place (no allocation). `speed` is 0..1 (1 = full). The heading turns slowly
 * with a smooth position-based flow field (no jitter); motes wrap around the edges, so they always
 * stay inside [0,w) x [0,h). A pointer pushes motes within 140 px away at up to 30 px/s.
 */
export function stepMotes(
  m: Mote[],
  dtMs: number,
  w: number,
  h: number,
  pointer: { x: number; y: number } | null,
  speed: number,
): void {
  if (w <= 0 || h <= 0) return;
  const dt = Math.min(dtMs, 100) / 1000;
  for (let i = 0; i < m.length; i++) {
    const p = m[i]!;
    const turn = Math.sin(p.x * 0.009 + p.y * 0.013) * 0.6 * dt;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const vx = p.vx * c - p.vy * s;
    p.vy = p.vx * s + p.vy * c;
    p.vx = vx;
    let x = p.x + p.vx * dt * speed;
    let y = p.y + p.vy * dt * speed;
    if (pointer) {
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < POINTER_RADIUS * POINTER_RADIUS) {
        const d = Math.sqrt(d2);
        const push = (1 - d / POINTER_RADIUS) * POINTER_MAX_SPEED * dt;
        if (d > 0.001) {
          x += (dx / d) * push;
          y += (dy / d) * push;
        } else {
          x += push;
        }
      }
    }
    p.x = wrap(x, w);
    p.y = wrap(y, h);
  }
}

/** (1 - d/110) * 0.16, 0 at or beyond 110 px. */
export function linkAlpha(d: number): number {
  if (d < 0 || d >= LINK_DISTANCE) return 0;
  return (1 - d / LINK_DISTANCE) * LINK_MAX_ALPHA;
}

/** Pushes motes near a ripple's ring outward (in place), clamped to the viewport. */
export function pushFromRing(
  m: Mote[],
  cx: number,
  cy: number,
  radius: number,
  band: number,
  push: number,
  w: number,
  h: number,
): void {
  for (let i = 0; i < m.length; i++) {
    const p = m[i]!;
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    const off = Math.abs(d - radius);
    if (off >= band || d < 0.001) continue;
    const k = (1 - off / band) * push;
    p.x = Math.min(w, Math.max(0, p.x + (dx / d) * k));
    p.y = Math.min(h, Math.max(0, p.y + (dy / d) * k));
  }
}
