import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { ServicesContext } from '../../app/hooks';
import { onImportRetry } from '../../lib/lazyRetry';
import type { HubConnection } from '../../store/deviceStore';
import './loadError.css';

export type LoadErrorVariant = 'app' | 'route' | 'chart';

export const LOAD_ERROR_TITLE = "This part of AIROID couldn't load";

const noSubscription = () => () => {};

/** The hub connection, or undefined outside the providers (no polling: the sync store's events). */
function useConnection(): HubConnection | undefined {
  const sync = useContext(ServicesContext)?.sync;
  return useSyncExternalStore(
    sync?.subscribe ?? noSubscription,
    () => sync?.getSnapshot().connection,
  );
}

function reasonFor(chunk: boolean, connection: HubConnection | undefined): string | undefined {
  if (!chunk) return 'Something went wrong while showing it.';
  if (navigator.onLine === false) return 'This browser is offline.';
  if (connection === 'reconnecting' || connection === 'offline') return 'The hub is unreachable.';
  return undefined;
}

export interface LoadErrorProps {
  variant: LoadErrorVariant;
  /** A lazy chunk failed to load (otherwise: a render error). */
  chunk: boolean;
  /** A retry has already failed, so reloading is offered too. */
  retried: boolean;
  onRetry: () => void;
  /** Another boundary (or this one) retried the failed imports. */
  onImportRetried: () => void;
}

export function LoadError({ variant, chunk, retried, onRetry, onImportRetried }: LoadErrorProps) {
  const connection = useConnection();
  const root = useRef<HTMLDivElement>(null);
  const lost = useRef(false);
  const compact = variant === 'chart';
  const reason = reasonFor(chunk, connection);

  const retry = useCallback(() => {
    // The error is about to disappear: keep the keyboard position on the page.
    if (root.current?.contains(document.activeElement))
      root.current.closest<HTMLElement>('main')?.focus({ preventScroll: true });
    onRetry();
  }, [onRetry]);

  // One automatic retry each time the hub connection comes back. The first connect of a page load
  // is not a return: only a connection seen as lost counts.
  useEffect(() => {
    if (connection === 'reconnecting' || connection === 'offline') lost.current = true;
    else if (connection === 'online' && lost.current) {
      lost.current = false;
      if (chunk) retry();
    }
  }, [chunk, connection, retry]);

  useEffect(() => (chunk ? onImportRetry(onImportRetried) : undefined), [chunk, onImportRetried]);

  // A page-sized error takes focus; a chart's does not pull the user away from the page.
  useEffect(() => {
    if (!compact) root.current?.focus();
  }, [compact]);

  // The chart plot is role="img", which hides its content from assistive tech: lift that while
  // the plot holds an error with a button.
  useLayoutEffect(() => {
    if (!compact) return;
    const plot = root.current?.closest('[role="img"]');
    if (!plot) return;
    const label = plot.getAttribute('aria-label');
    plot.removeAttribute('role');
    plot.removeAttribute('aria-label');
    return () => {
      plot.setAttribute('role', 'img');
      if (label !== null) plot.setAttribute('aria-label', label);
    };
  }, [compact]);

  const body = (
    <div
      ref={root}
      className={`load-error load-error--${variant}`}
      role={compact ? 'status' : 'alert'}
      tabIndex={-1}
    >
      {compact ? (
        <p className="load-error__title">This chart couldn&apos;t load.</p>
      ) : (
        <h2 className="load-error__title">{LOAD_ERROR_TITLE}</h2>
      )}
      {reason && <p className="load-error__reason">{reason}</p>}
      <div className="load-error__actions">
        <button type="button" onClick={retry}>
          Try again
        </button>
        {(!chunk || retried) && (
          <button type="button" onClick={() => window.location.reload()}>
            Reload page
          </button>
        )}
      </div>
    </div>
  );
  return variant === 'app' ? <main className="load-error-page">{body}</main> : body;
}
