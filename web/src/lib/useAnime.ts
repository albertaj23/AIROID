// Ref-scoped Anime.js v4 scope, adapted from PlaySync web/src/lib/useAnime.ts (owner's repository).
import { createScope, type Scope } from 'animejs';
import { useCallback, useEffect, useRef } from 'react';

/**
 * Creates an Anime.js scope rooted at `ref` the first time `run` is called with the ref attached,
 * and reverts it on unmount (every animation started inside is undone, leaving final, visible
 * content). The scope is created lazily because a page usually renders its loading state first
 * and attaches the ref only once its data has arrived.
 */
export function useAnime<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const scopeRef = useRef<Scope | null>(null);

  const ensureScope = useCallback((): Scope | null => {
    if (!scopeRef.current && ref.current) scopeRef.current = createScope({ root: ref.current });
    return scopeRef.current;
  }, []);

  useEffect(
    () => () => {
      scopeRef.current?.revert();
      scopeRef.current = null;
    },
    [],
  );

  /** Runs `fn` with the scope active (with the root element); returns undefined if not attached. */
  const run = useCallback(
    <R>(fn: (root: T) => R): R | undefined => {
      const scope = ensureScope();
      const root = ref.current;
      if (!scope || !root) return undefined;
      return scope.execute(() => fn(root));
    },
    [ensureScope],
  );

  return { ref, scope: scopeRef, run };
}
