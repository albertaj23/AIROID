// The AIROID logo (docs/design/AIROID_DESIGN.md 6): an eye made of light that is also a map of
// the network. Motion owns the root's transforms (layoutId docking) and the gaze spring; Anime.js
// owns the SVG internals (ring, orbit, lids, pupil radius). One owner per element (7).
import { animate, utils } from 'animejs';
import { m, useSpring } from 'motion/react';
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ServicesContext } from '../../app/hooks';
import { useMotionPreference } from '../../lib/themeCore';
import { irisBus } from './irisBus';
import { useCaretValue, useIrisController, usePasswordActive } from './IrisContext';
import {
  FAIL_FLASH_MS,
  MAX_SATELLITES,
  ORBIT_SPIN_S,
  PULSE_MS,
  RING_SPIN_HOVER_S,
  irisState,
  type IrisSync,
} from './irisState';
import { Wordmark } from './Wordmark';
import './brand.css';

export type IrisSize = 'xl' | 'lg' | 'md' | 'sm';

export interface IrisProps {
  size: IrisSize;
  showWordmark?: boolean;
  interactive?: boolean;
  onActivate?: () => void;
  /** Replaces the live data (auth screens have none; tests and the gallery set it). */
  data?: { sync?: IrisSync; onlineCount?: number; categories?: readonly string[] };
}

const LID_OPEN = 19;
const LID_HALF = 9;
const CX = 32;
const ORBIT_R = 28;
const MAX_GAZE = 4;

const lidOffset = (l: 'open' | 'half' | 'closed') =>
  l === 'open' ? LID_OPEN : l === 'half' ? LID_HALF : 0;

const NONE = { subscribe: () => () => undefined, getSnapshot: () => undefined };

/** Sync state, online devices and the last command, from the app's stores when they exist. */
function useIrisData(data: IrisProps['data']) {
  const services = useContext(ServicesContext);
  const sync = useSyncExternalStore(
    services?.sync.subscribe ?? NONE.subscribe,
    services ? services.sync.getSnapshot : NONE.getSnapshot,
  );
  const snap = useSyncExternalStore(
    services?.store.subscribe ?? NONE.subscribe,
    services ? services.store.getSnapshot : NONE.getSnapshot,
  );
  const last = useSyncExternalStore(irisBus.subscribe, irisBus.getLast, irisBus.getLast);
  const online = snap?.devices.filter((d) => d.status === 'online') ?? [];
  return {
    sync: data?.sync ?? (sync?.connection as IrisSync | undefined) ?? 'offline',
    notice: sync?.notice,
    onlineCount: data?.onlineCount ?? online.length,
    categories: data?.categories ?? online.map((d) => d.type),
    last,
  };
}

const CATEGORY_CLASS = new Set(['light', 'switch', 'plug', 'sensor', 'thermostat', 'speaker']);

export function Iris({ size, showWordmark, interactive = true, onActivate, data }: IrisProps) {
  const { reduced } = useMotionPreference();
  const controller = useIrisController();
  const passwordActive = usePasswordActive();
  const caret = useCaretValue();
  const d = useIrisData(data);
  const gradId = `iris-grad-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const rootRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Re-evaluate when a command pulse or flash window ends.
  const lastAt = d.last?.at;
  useEffect(() => {
    if (lastAt === undefined) return;
    const t0 = window.setTimeout(() => setNow(Date.now()), 0);
    const t1 = window.setTimeout(() => setNow(Date.now()), PULSE_MS + 20);
    const t2 = window.setTimeout(() => setNow(Date.now()), FAIL_FLASH_MS + 20);
    return () => {
      window.clearTimeout(t0);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [lastAt]);

  const visual = irisState({
    sync: d.sync,
    notice: d.notice?.kind,
    onlineCount: size === 'xl' ? 0 : d.onlineCount,
    lastCommand: d.last,
    passwordActive,
    reducedMotion: reduced,
    now,
  });

  // --- element handles --------------------------------------------------------------------
  const spinRef = useRef<SVGGElement>(null);
  const orbitRef = useRef<SVGGElement>(null);
  const breatheRef = useRef<SVGGElement>(null);
  const onceRef = useRef<SVGGElement>(null);
  const pupilRef = useRef<SVGCircleElement>(null);
  const topRef = useRef<SVGRectElement>(null);
  const botRef = useRef<SVGRectElement>(null);
  const waveRef = useRef<SVGCircleElement>(null);
  const lidsNow = useRef<'open' | 'half' | 'closed'>(visual.lids);
  useEffect(() => {
    lidsNow.current = visual.lids;
  }, [visual.lids]);

  // --- ring and orbit rotation (Anime.js loops; speed changes avoid any jump) ----------------
  const spinAnim = useRef<ReturnType<typeof animate> | null>(null);
  const orbitAnim = useRef<ReturnType<typeof animate> | null>(null);
  const spinSeconds = visual.ringSpinSeconds;
  const orbiting = !reduced && visual.satellites > 0;
  useEffect(() => {
    const el = spinRef.current;
    if (!el || spinSeconds === null) {
      spinAnim.current?.pause();
      return;
    }
    spinAnim.current ??= animate(el, {
      rotate: 360,
      duration: spinSeconds * 1000,
      ease: 'linear',
      loop: true,
    });
    spinAnim.current.speed = spinSeconds / (hover ? RING_SPIN_HOVER_S : spinSeconds);
    spinAnim.current.play();
  }, [spinSeconds, hover]);
  useEffect(() => {
    const el = orbitRef.current;
    if (!el || !orbiting) {
      orbitAnim.current?.pause();
      return;
    }
    orbitAnim.current ??= animate(el, {
      rotate: 360,
      duration: ORBIT_SPIN_S * 1000,
      ease: 'linear',
      loop: true,
    });
    orbitAnim.current.play();
  }, [orbiting]);
  useEffect(
    () => () => {
      spinAnim.current?.revert();
      orbitAnim.current?.revert();
      spinAnim.current = null;
      orbitAnim.current = null;
    },
    [],
  );
  // Satellites spread out a little on hover.
  useEffect(() => {
    if (!orbitRef.current?.parentElement || reduced) return;
    const a = animate(orbitRef.current.parentElement, {
      scale: hover ? 1.06 : 1,
      duration: 280,
      ease: 'outQuad',
    });
    return () => void a.pause();
  }, [hover, reduced]);

  // --- breathing while reconnecting ---------------------------------------------------------
  const breathing = visual.breathing;
  useEffect(() => {
    const el = breatheRef.current;
    if (!el || !breathing) return;
    const a = animate(el, {
      scale: [1, 0.94],
      duration: 800,
      ease: 'inOutSine',
      alternate: true,
      loop: true,
    });
    return () => void a.revert();
  }, [breathing]);

  // --- lids: an instant move under reduced motion, otherwise 160 ms ---------------------------
  const lids = visual.lids;
  useEffect(() => {
    const top = topRef.current;
    const bot = botRef.current;
    if (!top || !bot) return;
    const o = lidOffset(lids);
    if (reduced) {
      utils.set(top, { translateY: -o });
      utils.set(bot, { translateY: o });
      return;
    }
    const a = animate(top, { translateY: -o, duration: 160, ease: 'outQuad' });
    const b = animate(bot, { translateY: o, duration: 160, ease: 'outQuad' });
    return () => {
      a.pause();
      b.pause();
    };
  }, [lids, reduced]);

  const blink = useCallback(
    (closeMs = 120, openMs = 180): Promise<void> => {
      const top = topRef.current;
      const bot = botRef.current;
      if (reduced || !top || !bot || lidsNow.current !== 'open') return Promise.resolve();
      return new Promise((resolve) => {
        animate(top, { translateY: 0, duration: closeMs, ease: 'inQuad' });
        animate(bot, { translateY: 0, duration: closeMs, ease: 'inQuad' }).then(() => {
          const o = lidOffset(lidsNow.current);
          animate(top, { translateY: -o, duration: openMs, ease: 'outQuad' });
          animate(bot, { translateY: o, duration: openMs, ease: 'outQuad' }).then(() => resolve());
        });
      });
    },
    [reduced],
  );

  const wave = useCallback(() => {
    const el = waveRef.current;
    if (!el || reduced) return;
    animate(el, { r: [19, 30], opacity: [0.7, 0], duration: 700, ease: 'outQuad' });
  }, [reduced]);

  // Random blink every 6 to 12 s.
  useEffect(() => {
    if (reduced) return;
    let t: number;
    const schedule = () => {
      t = window.setTimeout(
        () => {
          if (!document.hidden) void blink();
          schedule();
        },
        6000 + Math.random() * 6000,
      );
    };
    schedule();
    return () => window.clearTimeout(t);
  }, [reduced, blink]);

  // Resynced notice: one blink plus a ring wave.
  const noticeAt = d.notice?.at;
  const noticeBlink = visual.noticeBlink;
  useEffect(() => {
    if (!noticeBlink) return;
    void blink();
    wave();
  }, [noticeAt, noticeBlink, blink, wave]);

  // Command pulse on the pupil radius.
  const pulse = visual.pupilPulse;
  useEffect(() => {
    const el = pupilRef.current;
    if (!el || !pulse) return;
    const a = animate(el, {
      r: [7, pulse === 'dilate' ? 9 : 5, 7],
      duration: PULSE_MS,
      ease: 'inOutSine',
    });
    return () => void a.revert();
  }, [pulse, lastAt]);

  // First-run celebration: three blinks, one spin, a wave; about 1.1 s, once per call.
  const celebrating = useRef(false);
  useEffect(() => {
    controller.setCelebrate(() => {
      if (reduced || celebrating.current) return;
      celebrating.current = true;
      if (onceRef.current)
        animate(onceRef.current, { rotate: [0, 360], duration: 1000, ease: 'inOutCubic' });
      wave();
      void (async () => {
        for (let i = 0; i < 3; i++) await blink(90, 110);
        celebrating.current = false;
      })();
    });
    return () => controller.setCelebrate(null);
  }, [controller, reduced, blink, wave]);

  // --- gaze: Motion spring, mouse only ------------------------------------------------------
  const gx = useSpring(0, { stiffness: 120, damping: 18 });
  const gy = useSpring(0, { stiffness: 120, damping: 18 });
  const idle = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (reduced || caret !== null) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !rootRef.current) return;
      const r = rootRef.current.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const dist = Math.hypot(dx, dy) || 1;
      const k = Math.min(MAX_GAZE, dist / 30) / dist;
      gx.set(dx * k);
      gy.set(dy * k);
      window.clearTimeout(idle.current);
      idle.current = window.setTimeout(() => {
        gx.set(0);
        gy.set(0);
      }, 8000);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.clearTimeout(idle.current);
    };
  }, [reduced, caret, gx, gy]);
  useEffect(() => {
    if (reduced) {
      gx.jump(0);
      gy.jump(0);
    } else if (caret !== null) {
      gx.set(caret * MAX_GAZE);
      gy.set(1.5);
    }
  }, [caret, reduced, gx, gy]);

  const sats = useMemo(() => {
    const n = visual.satellites;
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const cat = d.categories[i];
      return {
        i,
        x: CX + ORBIT_R * Math.cos(a),
        y: CX + ORBIT_R * Math.sin(a),
        cls: `iris__sat iris__sat--${cat && CATEGORY_CLASS.has(cat) ? cat : 'generic'}`,
      };
    });
  }, [visual.satellites, d.categories]);

  const count = d.sync === 'online' || d.sync === 'reconnecting' ? d.onlineCount : 0;
  const tip = `AIROID · ${count} ${count === 1 ? 'device' : 'devices'} online${
    count > MAX_SATELLITES ? ` (+${count - MAX_SATELLITES} beyond the orbit)` : ''
  }`;
  const withWord = showWordmark ?? size !== 'sm';
  const cls = [
    'iris',
    `iris--${size}`,
    visual.glow && 'iris--glow',
    visual.saturation < 1 && 'iris--dim',
    passwordActive && 'iris--private',
  ]
    .filter(Boolean)
    .join(' ');

  const svg = (
    <svg className="iris__svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className="iris__stop-a" />
          <stop offset="1" className="iris__stop-b" />
        </linearGradient>
        <clipPath id={`${gradId}-eye`}>
          <circle cx={CX} cy={CX} r="17.5" />
        </clipPath>
      </defs>
      <circle className="iris__orbit" cx={CX} cy={CX} r={ORBIT_R} />
      <g className="iris__orbit-scale">
        <g ref={orbitRef} className="iris__turn">
          {sats.map((s) => (
            <circle key={s.i} className={s.cls} cx={s.x} cy={s.y} r="2" />
          ))}
        </g>
      </g>
      <g ref={breatheRef} className="iris__turn">
        <g ref={onceRef} className="iris__turn">
          <g ref={spinRef} className="iris__turn">
            <circle
              className={`iris__ring iris__ring--${visual.ringColor}`}
              cx={CX}
              cy={CX}
              r="19"
              stroke={visual.ringColor === 'gradient' ? `url(#${gradId})` : undefined}
            />
          </g>
        </g>
      </g>
      <circle ref={waveRef} className="iris__wave" cx={CX} cy={CX} r="19" opacity="0" />
      <m.g className="iris__gaze" style={{ x: gx, y: gy }}>
        <circle ref={pupilRef} className="iris__pupil" cx={CX} cy={CX} r="7" />
        <circle className="iris__catch" cx="34.6" cy="29.4" r="2" />
      </m.g>
      <g clipPath={`url(#${gradId}-eye)`}>
        <rect ref={topRef} className="iris__lid" x="10" y="14" width="44" height="18" />
        <rect ref={botRef} className="iris__lid" x="10" y="32" width="44" height="18" />
      </g>
    </svg>
  );

  return (
    <m.div
      layoutId="iris"
      ref={rootRef}
      className={cls}
      data-iris-anchor=""
      data-iris-lids={visual.lids}
      data-iris-ring={visual.ringColor}
      data-iris-satellites={visual.satellites}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <span className="iris__mark">
        {interactive ? (
          <button
            type="button"
            className="iris__button"
            aria-label="AIROID — open command palette (⌘K)"
            onClick={onActivate}
          >
            {svg}
          </button>
        ) : (
          svg
        )}
        {interactive && (
          <span className="iris__tip" aria-hidden="true">
            {tip}
          </span>
        )}
      </span>
      {withWord && <Wordmark />}
    </m.div>
  );
}

export { RING_SPIN_HOVER_S };
