import { useLayoutEffect, type ReactNode } from 'react';
import { useAuthScene } from './auth/sceneContext';

/**
 * One card of the signed-out scene (components/auth/AuthScene.tsx, a parent route): the page
 * renders its own form or section inside, and names the headline that goes beside it.
 */
export function AuthFrame({
  headline,
  line,
  children,
}: {
  headline: string;
  line: string;
  children: ReactNode;
}) {
  const { setCopy } = useAuthScene();
  // Before paint, so the headline arrives with its card.
  useLayoutEffect(() => setCopy(headline, line), [headline, line, setCopy]);
  return children;
}
