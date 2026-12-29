// How a form in the auth scene tells the scene what is happening. A page that joins the scene
// needs three things: <AuthFrame headline line>, useSceneReport(busy, error), and, if it can
// succeed, `useAuthScene().succeed()` before it navigates.
import { createContext, useContext, useEffect, useState } from 'react';
import { useMotionPreference } from '../../lib/themeCore';

/** The longest a success may hold back navigation (docs/design 22.3: at most 450 ms). */
export const SUCCESS_HOLD_MS = 420;

export type SceneMood = 'idle' | 'submitting' | 'refused' | 'success';

export interface AuthSceneApi {
  setCopy: (headline: string, line: string) => void;
  report: (mood: Exclude<SceneMood, 'success'>) => void;
  /** Lights the whole scene. Resolves when it is time to move on (at once under reduced motion). */
  succeed: () => Promise<void>;
}

export const AuthSceneContext = createContext<AuthSceneApi>({
  setCopy: () => undefined,
  report: () => undefined,
  succeed: () => Promise.resolve(),
});

export const useAuthScene = (): AuthSceneApi => useContext(AuthSceneContext);

export function useSceneReport(busy: boolean, error: string | null): void {
  const { report } = useAuthScene();
  useEffect(() => {
    report(busy ? 'submitting' : error ? 'refused' : 'idle');
  }, [busy, error, report]);
}

/**
 * For a page that redirects as soon as the session exists: true while the success moment is
 * still playing, so the redirect waits for it. Never true under reduced motion.
 */
export function useSuccessHold(succeeded: boolean): boolean {
  const { succeed } = useAuthScene();
  const { reduced } = useMotionPreference();
  const [released, setReleased] = useState(false);
  useEffect(() => {
    if (!succeeded) return;
    let live = true;
    void succeed().then(() => live && setReleased(true));
    return () => {
      live = false;
    };
  }, [succeeded, succeed]);
  return succeeded && !released && !reduced;
}
