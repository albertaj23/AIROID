// The Pulse layer (docs/design/AIROID_DESIGN.md 7.4): a fixed, click-through overlay that draws a
// light travelling from the Iris to the device a command was sent to. It is decoration for a real
// event and never says "success": arrival shows nothing extra (the Object's bloom comes from the
// confirmed state). If the command fails, a rose dot returns along the same path.
// Anime.js owns the SVG internals (dot and trail); phases are timer-driven, so a throttled
// animation frame can never leave a Pulse stuck. Reduced motion: no Pulse at all.
import { animate } from 'animejs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMotionPreference } from '../../lib/themeCore';
import '../overview/pulse.css';
import {
  ALIVE_MAX,
  BACK_MS,
  TRAIL_PX,
  TRAIL_STEPS,
  WAIT_MS,
  makePulse,
  pathD,
  pointAt,
  type PulseSpec,
} from '../overview/pulseMath';
import { pulseBus, type PulseEvent, type PulseResult } from './pulseBus';

/** Runs `frame(t)` for `ms`, then `done()` once; a timer guarantees the end if frames stop. */
function run(ms: number, frame: (t: number) => void, done: () => void): () => void {
  const proxy = { t: 0 };
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(guard);
    frame(1);
    done();
  };
  const guard = window.setTimeout(finish, ms + 80);
  const anim = animate(proxy, {
    t: 1,
    duration: ms,
    ease: 'inOutSine',
    onUpdate: () => {
      if (!finished) frame(proxy.t);
    },
    onComplete: finish,
  });
  return () => {
    finished = true;
    window.clearTimeout(guard);
    anim.pause();
  };
}

type Phase = 'out' | 'waiting' | 'back';

function PulseItem({
  spec,
  result,
  onEnd,
}: {
  spec: PulseSpec;
  result: PulseResult | undefined;
  onEnd: (id: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>('out');
  const dot = useRef<SVGCircleElement>(null);
  const trail = useRef<SVGPathElement>(null);
  const back = useRef<SVGCircleElement>(null);
  const resultRef = useRef(result);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);

  useEffect(() => {
    const place = (t: number) => {
      const pt = pointAt(spec, t);
      dot.current?.setAttribute('cx', String(pt.x));
      dot.current?.setAttribute('cy', String(pt.y));
      // The trail is the last ~40 px of the curve behind the dot, drawn from samples.
      const span = TRAIL_PX / Math.max(spec.dist, TRAIL_PX);
      const t0 = Math.max(0, t - span);
      let d = '';
      for (let i = 0; i <= TRAIL_STEPS; i++) {
        const q = pointAt(spec, t0 + ((t - t0) * i) / TRAIL_STEPS);
        d += `${i === 0 ? 'M' : 'L'} ${q.x.toFixed(1)} ${q.y.toFixed(1)} `;
      }
      trail.current?.setAttribute('d', d);
      trail.current?.setAttribute('opacity', String(t >= 1 ? 0 : 0.55));
    };
    place(0);
    return run(spec.ms, place, () => {
      dot.current?.setAttribute('opacity', '0');
      trail.current?.setAttribute('opacity', '0');
      setPhase(resultRef.current === 'fail' ? 'back' : 'waiting');
    });
  }, [spec]);

  // A failure that arrives after the dot has landed turns the waiting phase into the return.
  const shown: Phase = phase === 'waiting' && result === 'fail' ? 'back' : phase;
  useEffect(() => {
    if (shown === 'waiting') {
      if (result === 'ok') onEnd(spec.id);
      const t = window.setTimeout(() => onEnd(spec.id), WAIT_MS);
      return () => window.clearTimeout(t);
    }
    if (shown !== 'back') return undefined;
    return run(
      BACK_MS,
      (t) => {
        const pt = pointAt(spec, 1 - t);
        back.current?.setAttribute('cx', String(pt.x));
        back.current?.setAttribute('cy', String(pt.y));
      },
      () => onEnd(spec.id),
    );
  }, [shown, result, spec, onEnd]);

  return (
    <g data-pulse={spec.id} data-pulse-phase={shown} data-pulse-result={result}>
      <path className="pulse__path" d={pathD(spec)} data-pulse-path="" />
      <path ref={trail} className="pulse__trail" />
      <circle
        ref={dot}
        className="pulse__dot"
        r="3"
        cx={spec.from.x}
        cy={spec.from.y}
        data-pulse-dot=""
      />
      {shown === 'back' && (
        <circle
          ref={back}
          className="pulse__back"
          r="3"
          cx={spec.to.x}
          cy={spec.to.y}
          data-pulse-return=""
        />
      )}
    </g>
  );
}

export function PulseLayer() {
  const { reduced } = useMotionPreference();
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);
  const [pulses, setPulses] = useState<PulseSpec[]>([]);
  const [results, setResults] = useState<Record<string, PulseResult>>({});

  const end = useCallback((id: string) => {
    setPulses((all) => all.filter((p) => p.id !== id));
    setResults((r) => {
      if (!(id in r)) return r;
      const { [id]: _gone, ...rest } = r;
      return rest;
    });
  }, []);

  useEffect(
    () =>
      pulseBus.subscribe((e: PulseEvent) => {
        if (reducedRef.current || document.hidden) return;
        if (e.kind === 'send') {
          const spec = makePulse(e.commandId, e.from, e.to);
          setPulses((all) => [...all.filter((p) => p.id !== spec.id), spec].slice(-ALIVE_MAX));
        } else {
          setResults((r) => ({ ...r, [e.commandId]: e.result }));
        }
      }),
    [],
  );

  return (
    <svg className="pulse" width="100%" height="100%" aria-hidden="true" focusable="false">
      {pulses.map((p) => (
        <PulseItem key={p.id} spec={p} result={results[p.id]} onEnd={end} />
      ))}
    </svg>
  );
}
