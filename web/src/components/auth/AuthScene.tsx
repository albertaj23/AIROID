/**
 * "First light" (docs/design 22.3): the parent route of the signed-out pages. The Iris, the
 * headline, the room drawing and the fog stay mounted while the card changes between pages.
 *
 * To add a form here (sign-up): put its route inside this one in AppRoutes, wrap the page in
 * <AuthFrame headline line>, and call useSceneReport(busy, error) and, before navigating,
 * useAuthScene().succeed(). The card reshaping, the lights and the fog then work by themselves.
 */
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Outlet, useLocation } from 'react-router';
import { useGsap } from '../../lib/gsap/useGsap';
import type * as AuthMotion from '../../lib/gsap/auth';
import { useMotionPreference } from '../../lib/themeCore';
import { useFogAllowed } from '../ambient/fogGate';
import { Iris } from '../brand/Iris';
import { RippleRings } from '../ui/RippleRings';
import {
  FORGOT_COPY,
  GOOGLE_COPY,
  JOIN_COPY,
  RESET_COPY,
  SIGN_IN_COPY,
  SIGN_UP_COPY,
  VERIFY_COPY,
  WELCOME_COPY,
} from './copy';
import { HomeSketch, SKETCH_ITEMS } from './HomeSketch';
import {
  AuthSceneContext,
  SUCCESS_HOLD_MS,
  type AuthSceneApi,
  type SceneMood,
} from './sceneContext';
import '../../styles/auth-scene.css';

const loadMotion = () => import('../../lib/gsap/auth');
/** How long after a change of page a change of card size still counts as part of it. */
const RESHAPE_WINDOW_MS = 1500;

/** The fog chunk, asked for only when it may run; a failed load leaves the Field. */
function useFog(allowed: boolean): ReactNode {
  const [fog, setFog] = useState<{ Layer: ComponentType } | null>(null);
  useEffect(() => {
    if (!allowed || fog) return;
    let live = true;
    import('../ambient/FogBackdrop').then(
      (m) => live && setFog({ Layer: m.FogBackdrop }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [allowed, fog]);
  return allowed && fog ? createElement(fog.Layer) : null;
}

function Words({ text }: { text: string }) {
  return text.split(' ').map((word, i) => (
    <span key={`${text}-${i}`}>
      {i > 0 && ' '}
      <span className="auth-scene__word">
        <span data-word="">{word}</span>
      </span>
    </span>
  ));
}

/** What stands beside the card until the page names its own, so nothing moves on first load. */
function firstCopy(pathname: string) {
  if (pathname.startsWith('/join/')) return JOIN_COPY;
  if (pathname.startsWith('/reset/')) return RESET_COPY;
  if (pathname.startsWith('/verify/')) return VERIFY_COPY;
  if (pathname === '/forgot') return FORGOT_COPY;
  if (pathname === '/signup/google') return GOOGLE_COPY;
  if (pathname === '/signup') return SIGN_UP_COPY;
  if (pathname === '/welcome') return WELCOME_COPY;
  return SIGN_IN_COPY;
}

export function AuthScene() {
  const { reduced } = useMotionPreference();
  const { pathname } = useLocation();
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [copy, setCopyState] = useState(() => firstCopy(pathname));
  const [mood, setMood] = useState<SceneMood>('idle');
  const [filled, setFilled] = useState(0);

  // Another card starts from a dark room.
  const [page, setPage] = useState(pathname);
  if (page !== pathname) {
    setPage(pathname);
    setMood('idle');
    setFilled(0);
  }

  const motion = useGsap<typeof AuthMotion>(
    root,
    loadMotion,
    (m) => m.arrive(root.current!, card.current),
    !reduced,
  );

  const api = useMemo<AuthSceneApi>(
    () => ({
      setCopy: (headline, line) => setCopyState({ headline, line }),
      report: (next) => setMood((m) => (m === 'success' ? m : next)),
      succeed: () => {
        setMood('success');
        const still =
          root.current?.ownerDocument.documentElement.classList.contains('motion-reduced');
        if (still) return Promise.resolve();
        if (motion.current && root.current) motion.current.bloom(root.current);
        return new Promise((done) => window.setTimeout(done, SUCCESS_HOLD_MS));
      },
    }),
    [motion],
  );

  // The signed-out screens ask the Field for 1.4x the motes (design 9.4).
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.fieldDensity = 'dense';
    return () => {
      delete html.dataset.fieldDensity;
    };
  }, []);

  // A new headline rises in (the first one is part of the arrival).
  const shown = useRef('');
  useLayoutEffect(() => {
    if (shown.current && shown.current !== copy.headline && motion.current && root.current)
      motion.current.raiseWords(root.current);
    shown.current = copy.headline;
  }, [copy.headline, motion]);

  // The card keeps its place between pages and glides to its new size.
  const reshapeUntil = useRef(0);
  useLayoutEffect(() => {
    reshapeUntil.current = performance.now() + RESHAPE_WINDOW_MS;
  }, [pathname, copy.headline]);
  useEffect(() => {
    const el = card.current;
    if (!el || reduced || typeof ResizeObserver === 'undefined') return;
    let last: AuthMotion.CardState | null = null;
    let height = 0;
    let busy = false;
    const settle = () => {
      busy = false;
      height = el.offsetHeight;
      last = motion.current?.captureCard(el) ?? null;
    };
    const observer = new ResizeObserver(() => {
      if (busy || el.offsetHeight === height) return;
      if (last && motion.current && performance.now() < reshapeUntil.current) {
        busy = true;
        motion.current.reshapeCard(last, el, settle);
      } else settle();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [reduced, motion]);

  const onInput = useCallback((e: FormEvent<HTMLElement>) => {
    const inputs = [...e.currentTarget.querySelectorAll('input')];
    setFilled(inputs.filter((i) => i.value !== '').length);
    setMood((m) => (m === 'refused' ? 'idle' : m));
  }, []);

  const fog = useFog(useFogAllowed());
  const lit = mood === 'success' ? SKETCH_ITEMS : mood === 'refused' ? 0 : filled;

  return (
    <AuthSceneContext.Provider value={api}>
      <div ref={root} className="auth-scene" data-mood={mood}>
        {fog}
        <div className="auth-scene__stage">
          <div className="auth-scene__mark rings-host">
            <RippleRings size={132} step={24} count={3} />
            {/* No hub data here: the signed-out state, the password lids and the setup cheer. */}
            <Iris
              size="xl"
              showWordmark
              interactive={false}
              data={{ sync: 'unauthenticated', onlineCount: 0, categories: [] }}
            />
          </div>
          <p className="auth-scene__headline">
            <span>
              <Words text={copy.headline} />
            </span>
          </p>
          <p className="auth-scene__line">{copy.line}</p>
          <HomeSketch lit={lit} />
        </div>
        <main className="auth-scene__side">
          <div ref={card} className="auth-scene__card" onInput={onInput} onChange={onInput}>
            <Outlet />
          </div>
        </main>
      </div>
    </AuthSceneContext.Provider>
  );
}
