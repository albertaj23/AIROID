// Slide-to-act for destructive and irreversible confirmations (design 21.1). Written for AIROID
// after the behaviour of "Slide to Confirm" by Emirhan Albayrak (MIT, 21st.dev); no code of it
// was available or copied.
//
// Motion owns one value, the thumb's share of the travel; CSS draws thumb, fill and label from
// the custom properties --p and --fade written through the CSSOM. Outcomes never wait for an
// animation: confirming is decided on release or by a timer.
import '../../styles/slide.css';
import {
  animate,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotionConfig,
  type AnimationPlaybackControls,
  type ValueAnimationTransition,
} from 'motion/react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { shake } from '../../lib/motion';
import { durations, spring } from '../../lib/motionTokens';
import { SlideIcon, type SlideIconName } from './SlideIcon';
import {
  clamp01,
  dragProgress,
  magnet,
  shouldConfirm,
  SNAP_AT,
  velocity,
  type Sample,
} from './slideMath';

export type SlideTone = 'neutral' | 'unlock' | 'danger';

export interface SlideToConfirmProps {
  /** Visible text and accessible name, e.g. "Slide to delete group". */
  label: string;
  tone?: SlideTone;
  icon?: SlideIconName;
  /** Drives loading, then success or error. */
  onConfirm: () => Promise<unknown>;
  loadingLabel?: string;
  successLabel?: string;
  /** Shown after a failure; default: the error's message. */
  errorLabel?: string;
  disabled?: boolean;
}

type Status = 'idle' | 'loading' | 'success' | 'error';

export const HINT = 'Slide or press Enter to confirm';
export const CHARGE_MS = 400;
export const SUCCESS_RESET_MS = 1500;
const ERROR_RESET_MS = 4000;
const SHAKE_MS = 360;
const NUDGE = 0.2;
/** Thumb (48) plus the 4 px it keeps from each end of the track. */
const THUMB_SPACE = 56;

const TONE_ICON: Record<SlideTone, SlideIconName> = {
  neutral: 'arrow-right',
  unlock: 'unlock',
  danger: 'trash',
};

export function SlideToConfirm({
  label,
  tone = 'neutral',
  icon,
  onConfirm,
  loadingLabel = 'Working…',
  successLabel = 'Done',
  errorLabel,
  disabled = false,
}: SlideToConfirmProps) {
  const hintId = useId();
  const reduced = useReducedMotionConfig() === true;
  const root = useRef<HTMLDivElement>(null);
  const progress = useMotionValue(0);
  const [status, setStatusState] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [armed, setArmed] = useState(false);
  const [charging, setCharging] = useState(false);
  const statusRef = useRef<Status>('idle');
  const mounted = useRef(true);
  const anim = useRef<AnimationPlaybackControls | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const charge = useRef<string | null>(null);
  const drag = useRef<{
    id: number;
    x: number;
    from: number;
    travel: number;
    p: number;
    samples: Sample[];
  } | null>(null);

  useMotionValueEvent(progress, 'change', (v) => {
    root.current?.style.setProperty('--p', String(v));
    root.current?.style.setProperty('--fade', String(clamp01(1 - 1.4 * v)));
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      // A charge or reset that is still pending must not fire once the control is gone.
      mounted.current = false;
      clearTimeout(timer.current);
      anim.current?.stop();
    };
  }, []);

  const setStatus = (s: Status) => {
    statusRef.current = s;
    setStatusState(s);
  };
  const later = (ms: number, fn: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(fn, ms);
  };
  const moveTo = (to: number, transition: ValueAnimationTransition<number> = spring.snappy) => {
    anim.current?.stop();
    if (reduced) progress.set(to);
    else anim.current = animate(progress, to, transition);
  };
  const inert = () =>
    disabled || statusRef.current === 'loading' || statusRef.current === 'success';

  /** Back to the start, ready again (also clears a shown error). */
  const rest = () => {
    clearTimeout(timer.current);
    if (statusRef.current === 'error') setStatus('idle');
    setArmed(false);
    moveTo(0);
  };

  async function confirm() {
    if (inert()) return;
    clearTimeout(timer.current);
    charge.current = null;
    setCharging(false);
    setArmed(true);
    setStatus('loading');
    moveTo(1, { duration: durations.quick / 1000 });
    try {
      await onConfirm();
      if (!mounted.current) return;
      setStatus('success');
      later(SUCCESS_RESET_MS, () => {
        setStatus('idle');
        rest();
      });
    } catch (e) {
      if (!mounted.current) return;
      setError(errorLabel ?? (e instanceof Error && e.message ? e.message : 'That did not work'));
      setStatus('error');
      setArmed(false);
      if (!reduced) shake(root.current);
      later(reduced ? 0 : SHAKE_MS, () => {
        moveTo(0);
        later(ERROR_RESET_MS, () => setStatus('idle'));
      });
    }
  }

  function startCharge(key: string) {
    if (inert() || charge.current !== null) return;
    rest();
    charge.current = key;
    setCharging(true);
    moveTo(1, { duration: CHARGE_MS / 1000, ease: 'linear' });
    later(CHARGE_MS, () => void confirm());
  }

  function cancelCharge() {
    if (charge.current === null) return;
    charge.current = null;
    setCharging(false);
    rest();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) startCharge(e.key);
      return;
    }
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    if (inert()) return;
    if (e.key === 'End') {
      void confirm();
      return;
    }
    const from = drag.current ? drag.current.p : progress.get();
    const step = e.key === 'ArrowRight' ? NUDGE : -NUDGE;
    const to = e.key === 'Home' ? 0 : clamp01(Math.round((from + step) * 100) / 100);
    rest();
    setArmed(to >= SNAP_AT);
    moveTo(to);
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') e.preventDefault();
    if (e.key === charge.current) cancelCharge();
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (inert() || e.button !== 0 || drag.current) return;
    cancelCharge();
    clearTimeout(timer.current);
    if (statusRef.current === 'error') setStatus('idle');
    anim.current?.stop();
    const from = clamp01(progress.get());
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      from,
      travel: e.currentTarget.getBoundingClientRect().width - THUMB_SPACE,
      p: from,
      samples: [{ x: e.clientX, t: e.timeStamp }],
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function track(e: PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return null;
    d.samples = [...d.samples.slice(-8), { x: e.clientX, t: e.timeStamp }];
    d.p = dragProgress(d.from, e.clientX - d.x, d.travel);
    return d;
  }

  function onPointerMove(e: PointerEvent) {
    const d = track(e);
    if (!d) return;
    setArmed(d.p >= SNAP_AT);
    progress.set(magnet(d.p));
  }

  function onPointerUp(e: PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    // A still pointer emits no move events, so the release sample is what ages an old flick out.
    track(e);
    drag.current = null;
    if (shouldConfirm(d.p, velocity(d.samples))) void confirm();
    else rest();
  }

  function onPointerCancel(e: PointerEvent) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    rest();
  }

  const off = disabled || status === 'loading' || status === 'success';
  const text =
    status === 'loading'
      ? loadingLabel
      : status === 'success'
        ? successLabel
        : status === 'error'
          ? error
          : label;

  return (
    <div className="slide-wrap">
      <div
        ref={root}
        className={`slide slide--${tone}`}
        role="button"
        tabIndex={0}
        aria-label={label}
        aria-describedby={hintId}
        aria-disabled={off || undefined}
        aria-busy={status === 'loading' || undefined}
        data-status={status}
        data-armed={armed || undefined}
        data-charging={charging || undefined}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={cancelCharge}
        onClick={(e) => {
          // Screen readers activate with a synthetic click (detail 0); a real click does nothing.
          if (e.detail === 0 && !inert()) startCharge('click');
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
      >
        <span className="slide__fill" aria-hidden="true" />
        <span className="slide__target" aria-hidden="true" />
        <span className="slide__label" aria-hidden="true">
          {text}
        </span>
        <span className="slide__thumb" aria-hidden="true">
          {status === 'loading' ? (
            <span className="spinner" />
          ) : (
            <SlideIcon name={status === 'success' ? 'check' : (icon ?? TONE_ICON[tone])} />
          )}
        </span>
      </div>
      <span id={hintId} className="visually-hidden">
        {HINT}
      </span>
      <span className="visually-hidden" aria-live="polite">
        {status === 'idle' ? '' : text}
      </span>
    </div>
  );
}
