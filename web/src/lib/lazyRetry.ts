/**
 * Dynamic imports that can be retried (UI6-02).
 *
 * Two caches stand in the way of a retry. `React.lazy` keeps its rejection for ever, so a failed
 * component is re-created before the next attempt. Some engines also keep a failed module in the
 * module map (the older HTML rule), so when the plain `import()` fails a second time the chunk is
 * fetched again under `?retry=<n>`, a URL the engine has not seen. Current Chrome re-fetches, so
 * the query is only a fallback. It needs the URL in the error message (Chrome, Firefox); Safari
 * gives none, and there "Reload page" is the way out.
 */
import { createElement, lazy, type ComponentType } from 'react';

/** A lazily loaded part of the app could not be fetched or started. */
export class ChunkLoadError extends Error {
  constructor(cause: unknown) {
    super("This part of the app couldn't load.", { cause });
    this.name = 'ChunkLoadError';
  }
}

/** The script URL a failed import names, only if it is one of this app's own hashed chunks. */
export function chunkUrlOf(error: unknown, origin: string): string | undefined {
  const message = error instanceof Error ? error.message : '';
  const match = /dynamically imported module:\s*(\S+)/i.exec(message);
  if (!match) return undefined;
  try {
    const url = new URL(match[1]!);
    if (url.origin !== origin || !/^\/assets\/[^/]+\.js$/.test(url.pathname)) return undefined;
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

export interface RetryOptions {
  importUrl?: (url: string) => Promise<unknown>;
  origin?: string;
}

/** Wraps a loader so that calling it again after a rejection really tries again. */
export function retryingImport<M>(load: () => Promise<M>, o: RetryOptions = {}): () => Promise<M> {
  const importUrl = o.importUrl ?? ((url: string) => import(/* @vite-ignore */ url));
  let failedUrl: string | undefined;
  let retries = 0;
  return async () => {
    try {
      return await load();
    } catch (error) {
      const origin = o.origin ?? window.location.origin;
      // Only from the second failure on: the first retry of the plain import comes first.
      if (failedUrl !== undefined) {
        retries += 1;
        try {
          // The chunk's namespace has the same export names the loader's result has.
          return (await importUrl(`${failedUrl}?retry=${retries}`)) as M;
        } catch {
          throw error;
        }
      }
      failedUrl = chunkUrlOf(error, origin);
      throw error;
    }
  };
}

const failed = new Set<() => void>();
const listeners = new Set<() => void>();

/** Re-creates every lazy component that failed, so that its next render imports again. */
export function resetFailedImports(): void {
  for (const reset of failed) reset();
  failed.clear();
}

/** `resetFailedImports`, then tells every boundary showing a load error to render again. */
export function retryFailedImports(): void {
  resetFailedImports();
  for (const listener of [...listeners]) listener();
}

export function onImportRetry(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * `React.lazy` with retry. `pick` chooses the component from the module namespace. A failure is
 * thrown as ChunkLoadError to the nearest ErrorBoundary.
 */
export function lazyWithRetry<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
  options?: RetryOptions,
): ComponentType<P> {
  const run = retryingImport(load, options);
  const create = () =>
    lazy(() =>
      run()
        .then((module) => ({ default: pick(module) }))
        .catch((error: unknown) => {
          failed.add(reset);
          throw new ChunkLoadError(error);
        }),
    );
  let current = create();
  function reset() {
    current = create();
  }
  return function LazyWithRetry(props: P) {
    return createElement(current as unknown as ComponentType<P>, props);
  };
}
