// Direct manipulation for interactive Objects (8.4): vertical/arc/horizontal drag, tap, and the
// keyboard equivalents. Everything is commit-on-release: while a drag or key press is in progress
// only `draft` changes (drawn as the pending ghost); `onSet` runs once at the end.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { clamp, snapToStep } from './objectMath';
import { VIEW } from './types';

export interface Range {
  min: number;
  max: number;
  step: number;
}

export interface ControlOptions {
  enabled: boolean;
  /** Reported value the keyboard adjusts from. */
  value: number | undefined;
  range: Range;
  /** Maps a pointer position (viewBox units) and the zone it started in to a value. */
  fromPointer?: (pt: { x: number; y: number }, zone: string | null) => number | undefined;
  /** Called once with the final value. */
  onSet?: (value: number) => void;
  /** A press-and-release without drag. */
  onTap?: (zone: string | null) => void;
  /** Enter or Space. */
  onActivate?: () => void;
}

const MOVE_PX = 4;
const KEYS_UP = new Set(['ArrowUp', 'ArrowRight']);
const KEYS_DOWN = new Set(['ArrowDown', 'ArrowLeft']);
const KEYS_ADJUST = new Set([...KEYS_UP, ...KEYS_DOWN, 'Home', 'End']);

export function useObjectControl(o: ControlOptions) {
  const [draft, setDraft] = useState<number | undefined>(undefined);
  const draftRef = useRef<number | undefined>(undefined);
  const drag = useRef<{ x: number; y: number; zone: string | null; moved: boolean } | null>(null);
  const opts = useRef(o);
  useEffect(() => {
    opts.current = o;
  });

  const setBoth = useCallback((v: number | undefined) => {
    draftRef.current = v;
    setDraft(v);
  }, []);

  const commit = useCallback(() => {
    const v = draftRef.current;
    setBoth(undefined);
    if (v !== undefined && v !== opts.current.value) opts.current.onSet?.(v);
  }, [setBoth]);

  const point = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / (r.width || 1)) * VIEW,
      y: ((e.clientY - r.top) / (r.height || 1)) * VIEW,
    };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!opts.current.enabled || e.button > 0) return;
    const zone = (e.target as Element).closest?.('[data-zone]')?.getAttribute('data-zone') ?? null;
    drag.current = { x: e.clientX, y: e.clientY, zone, moved: false };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || !opts.current.fromPointer) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < MOVE_PX) return;
    const v = opts.current.fromPointer(point(e), d.zone);
    if (v === undefined) return;
    d.moved = true;
    const r = opts.current.range;
    setBoth(snapToStep(clamp(v, r.min, r.max), r.min, r.max, r.step));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) commit();
    else opts.current.onTap?.(d.zone);
  };
  const onPointerCancel = () => {
    drag.current = null;
    setBoth(undefined);
  };

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const c = opts.current;
    if (!c.enabled || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) c.onActivate?.();
      return;
    }
    if (!KEYS_ADJUST.has(e.key) || !c.onSet) return;
    e.preventDefault();
    const { min, max, step } = c.range;
    const base = draftRef.current ?? c.value ?? min;
    const next =
      e.key === 'Home' ? min : e.key === 'End' ? max : base + (KEYS_UP.has(e.key) ? step : -step);
    setBoth(snapToStep(clamp(next, min, max), min, max, step));
  };
  const onKeyUp = (e: KeyboardEvent<SVGSVGElement>) => {
    if (KEYS_ADJUST.has(e.key) && draftRef.current !== undefined) commit();
  };
  const onBlur = () => setBoth(undefined);

  if (!o.enabled) return { draft: undefined, props: {} };
  return {
    draft,
    props: {
      tabIndex: 0,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onKeyDown,
      onKeyUp,
      onBlur,
    },
  };
}
