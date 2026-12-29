// The Field: the animated background on every screen (docs/design/AIROID_DESIGN.md section 5).
// Four layers: base (body), aurora (CSS), motes (one canvas), grain (CSS). Mounted once in App.tsx
// outside the routes. The canvas loop is allocation-free; reduced motion and Calm Field draw one
// still frame. Real events arrive through fieldBus (device updates, sync changes).
import { useEffect, useRef } from 'react';
import { useServices } from '../../app/hooks';
import { useMotionPreference } from '../../lib/themeCore';
import {
  RIPPLE_MS,
  WAVE_MS,
  emitRipple,
  emitWave,
  subscribeField,
  type FieldEvent,
  type FieldTone,
} from './fieldBus';
import {
  LINK_DISTANCE,
  createMotes,
  linkAlpha,
  moteCount,
  pushFromRing,
  stepMotes,
  type Mote,
} from './motes';
import './ambient.css';

const FRAME_MS = 30;
/** Sign-in, register and setup: 1.4x the motes, still capped at MAX_COUNT (design 9.4). */
const AUTH_DENSITY = 1.4;
const RIPPLE_MAX_RADIUS = 160;
const SLOW_SPEED = 0.3;
const FADED_LINKS = 0.4;
const TONE_ALPHA = [0.35, 0.5, 0.5] as const;

interface Colors {
  muted: string;
  phosphor: string;
  ember: string;
  tone: Record<FieldTone, string>;
}

function readColors(): Colors {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, fallback: string) => cs.getPropertyValue(n).trim() || fallback;
  return {
    muted: v('--text-muted', '#93a0af'),
    phosphor: v('--phosphor', '#3ddcb4'),
    ember: v('--ember', '#ff7444'),
    tone: {
      ok: v('--phosphor', '#3ddcb4'),
      warn: v('--saffron', '#f4c24f'),
      info: v('--sky', '#8db8ff'),
      unknown: v('--fog', '#818d9b'),
    },
  };
}

/** Where the Iris is on screen: its anchor if a card has marked one, else the top-left corner. */
function irisPoint(): { x: number; y: number } {
  const el = document.querySelector('[data-iris-anchor]');
  if (el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return { x: 40, y: 40 };
}

interface Ring {
  active: boolean;
  x: number;
  y: number;
  tone: FieldTone;
  start: number;
}

export function AmbientField() {
  const { store, sync } = useServices();
  const { reduced, calmField } = useMotionPreference();
  const still = reduced || calmField;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** Target speed factor, written by the sync subscription and read by the loop. */
  const speedTarget = useRef(1);

  // Real events -> fieldBus (any motion mode; the engine decides whether to draw them).
  useEffect(() => {
    const canvas = canvasRef.current;
    const applySpeed = (slow: boolean) => {
      speedTarget.current = slow ? SLOW_SPEED : 1;
      if (canvas) canvas.dataset.speed = String(speedTarget.current);
    };
    let wasDown = false;
    let noticeAt: number | undefined;
    let lastWave = 0;
    const wave = (tone: FieldTone) => {
      const now = Date.now();
      if (now - lastWave < WAVE_MS) return;
      if (emitWave(tone)) lastWave = now;
    };
    const onSync = () => {
      const s = sync.getSnapshot();
      const down = s.connection === 'reconnecting' || s.connection === 'offline';
      applySpeed(down);
      if (wasDown && s.connection === 'online') wave('ok');
      wasDown = down;
      if (s.notice && s.notice.at !== noticeAt) wave('info');
      noticeAt = s.notice?.at;
    };
    const first = sync.getSnapshot();
    wasDown = first.connection === 'reconnecting' || first.connection === 'offline';
    noticeAt = first.notice?.at;
    applySpeed(wasDown);
    const offSync = sync.subscribe(onSync);

    const versions = new Map<string, number>();
    const onStore = () => {
      const snap = store.getSnapshot();
      if (!snap.loaded) {
        versions.clear();
        return;
      }
      for (const d of snap.devices) {
        const v = d.state?.version;
        const prev = versions.get(d.id);
        if (v !== undefined) versions.set(d.id, v);
        if (prev === undefined || v === undefined || v <= prev) continue;
        const tone: FieldTone =
          d.status === 'online' ? 'ok' : d.status === 'offline' ? 'warn' : 'unknown';
        const el = document.querySelector(`[data-object-id="${CSS.escape(d.id)}"]`);
        const r = el?.getBoundingClientRect();
        const onScreen =
          r &&
          r.width > 0 &&
          r.bottom > 0 &&
          r.top < window.innerHeight &&
          r.right > 0 &&
          r.left < window.innerWidth;
        const p = onScreen ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : irisPoint();
        emitRipple({ x: p.x, y: p.y, tone, key: d.id });
      }
    };
    onStore();
    const offStore = store.subscribe(onStore);
    return () => {
      offSync();
      offStore();
    };
  }, [store, sync]);

  // The canvas engine.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d') ?? null;
    if (!canvas || !ctx) return;

    let w = 0;
    let h = 0;
    let motes: Mote[] = [];
    let colors = readColors();
    let pointer: { x: number; y: number } | null = null;
    let raf = 0;
    let last = 0;
    let speed = speedTarget.current;
    const rings: Ring[] = [];
    for (let i = 0; i < 4; i++) rings.push({ active: false, x: 0, y: 0, tone: 'ok', start: 0 });
    const wave = { active: false, x: 0, y: 0, tone: 'ok' as FieldTone, start: 0 };
    let costSum = 0;
    let costN = 0;
    const cores = navigator.hardwareConcurrency || 8;
    // The auth screens' fog is the moving background while it runs (design 22.3).
    const off = () => document.documentElement.dataset.field === 'off';

    const draw = (now: number) => {
      ctx.clearRect(0, 0, w, h);
      if (off()) return;
      const fade =
        speed >= 1
          ? 1
          : FADED_LINKS + ((1 - FADED_LINKS) * (speed - SLOW_SPEED)) / (1 - SLOW_SPEED);
      // links
      ctx.lineWidth = 1;
      ctx.strokeStyle = colors.muted;
      const max2 = LINK_DISTANCE * LINK_DISTANCE;
      for (let i = 0; i < motes.length; i++) {
        const a = motes[i]!;
        for (let j = i + 1; j < motes.length; j++) {
          const b = motes[j]!;
          const dx = a.x - b.x;
          if (dx > LINK_DISTANCE || dx < -LINK_DISTANCE) continue;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= max2) continue;
          ctx.globalAlpha = linkAlpha(Math.sqrt(d2)) * fade;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      // motes
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i]!;
        ctx.globalAlpha = TONE_ALPHA[m.tone];
        ctx.fillStyle = m.tone === 0 ? colors.muted : m.tone === 1 ? colors.phosphor : colors.ember;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, 6.2832);
        ctx.fill();
      }
      // ripples and wave (loop mode only: they are never active in the still frame)
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i]!;
        if (!r.active) continue;
        const t = Math.max(0, (now - r.start) / RIPPLE_MS);
        if (t >= 1) {
          r.active = false;
          continue;
        }
        const e = 1 - (1 - t) * (1 - t);
        ctx.globalAlpha = (1 - t) * 0.5;
        ctx.strokeStyle = colors.tone[r.tone];
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(r.x, r.y, e * RIPPLE_MAX_RADIUS, 0, 6.2832);
        ctx.stroke();
      }
      if (wave.active) {
        const t = Math.max(0, (now - wave.start) / WAVE_MS);
        if (t >= 1) wave.active = false;
        else {
          const reach = Math.max(w, h) * 1.2;
          ctx.globalAlpha = Math.sin(t * Math.PI) * 0.1;
          ctx.strokeStyle = colors.tone[wave.tone];
          ctx.lineWidth = 56;
          ctx.beginPath();
          ctx.arc(wave.x, wave.y, t * reach, 0, 6.2832);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    };

    const setup = () => {
      const nw = Math.max(1, window.innerWidth);
      const nh = Math.max(1, window.innerHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(nw * dpr);
      canvas.height = Math.round(nh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (w > 0) {
        const sx = nw / w;
        const sy = h > 0 ? nh / h : 1;
        for (const m of motes) {
          m.x *= sx;
          m.y *= sy;
        }
      }
      const dense = document.documentElement.dataset.fieldDensity === 'dense';
      const count = moteCount(nw, nh, cores, dense ? AUTH_DENSITY : 1);
      if (motes.length > count) motes.length = count;
      else if (motes.length < count)
        motes = motes.concat(createMotes(nw, nh, count - motes.length, Math.random));
      w = nw;
      h = nh;
      draw(performance.now());
    };

    const frame = (ts: number) => {
      raf = requestAnimationFrame(frame);
      if (ts - last < FRAME_MS) return;
      const dt = last === 0 ? FRAME_MS : ts - last;
      last = ts;
      const t0 = performance.now();
      const target = speedTarget.current;
      const stepToward = Math.min(1, dt / 1000) * (1 - SLOW_SPEED);
      speed =
        speed < target
          ? Math.min(target, speed + stepToward)
          : Math.max(target, speed - stepToward);
      stepMotes(motes, dt, w, h, pointer, speed);
      for (let i = 0; i < rings.length; i++) {
        const r = rings[i]!;
        if (!r.active) continue;
        const t = Math.max(0, (ts - r.start) / RIPPLE_MS);
        pushFromRing(
          motes,
          r.x,
          r.y,
          (1 - (1 - t) * (1 - t)) * RIPPLE_MAX_RADIUS,
          24,
          30 * (dt / 1000),
          w,
          h,
        );
      }
      draw(ts);
      costSum += performance.now() - t0;
      if (++costN === 60) {
        canvas.dataset.frameMs = (costSum / costN).toFixed(2);
        costSum = 0;
        costN = 0;
      }
    };
    const start = () => {
      if (raf === 0 && !still && !document.hidden && !off()) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };
    const stop = () => {
      if (raf !== 0) cancelAnimationFrame(raf);
      raf = 0;
    };

    setup();

    const offTheme = new MutationObserver(() => {
      colors = readColors();
      draw(performance.now());
    });
    offTheme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    // Route-driven density hint (auth screens): resize the mote set in place, no remount.
    const offDensity = new MutationObserver(() => setup());
    offDensity.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-field-density'],
    });

    const offFog = new MutationObserver(() => {
      if (off()) stop();
      else start();
      draw(performance.now());
    });
    offFog.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-field'],
    });

    let ro: ResizeObserver | null = null;
    const onResize = () => setup();
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize);
      ro.observe(document.documentElement);
    } else {
      window.addEventListener('resize', onResize);
    }

    let offBus = () => {};
    let onVisibility: (() => void) | null = null;
    let onPointer: ((e: PointerEvent) => void) | null = null;
    let onLeave: (() => void) | null = null;
    if (!still) {
      offBus = subscribeField((e: FieldEvent) => {
        const now = performance.now();
        if (e.kind === 'ripple') {
          const slot = rings.find((r) => !r.active);
          if (!slot) return;
          slot.active = true;
          slot.x = e.x;
          slot.y = e.y;
          slot.tone = e.tone;
          slot.start = now;
        } else {
          const p = irisPoint();
          wave.active = true;
          wave.x = p.x;
          wave.y = p.y;
          wave.tone = e.tone;
          wave.start = now;
        }
      });
      onVisibility = () => (document.hidden ? stop() : start());
      document.addEventListener('visibilitychange', onVisibility);
      onPointer = (e) => {
        pointer = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null;
      };
      onLeave = () => {
        pointer = null;
      };
      window.addEventListener('pointermove', onPointer, { passive: true });
      document.documentElement.addEventListener('pointerleave', onLeave);
      start();
    }

    return () => {
      stop();
      offBus();
      offTheme.disconnect();
      offDensity.disconnect();
      offFog.disconnect();
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
      if (onPointer) window.removeEventListener('pointermove', onPointer);
      if (onLeave) document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [still]);

  return (
    <div className="ambient" aria-hidden="true" data-testid="ambient-field">
      <div className="ambient__aurora ambient__aurora--ember" />
      <div className="ambient__aurora ambient__aurora--phosphor" />
      <canvas ref={canvasRef} className="ambient__canvas" data-speed="1" />
      <div className="ambient__grain" />
    </div>
  );
}
