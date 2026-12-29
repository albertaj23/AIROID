import { useEffect, useId, useRef, useState } from 'react';
import { useServices, useSyncStatus } from '../app/hooks';
import { breathe } from '../lib/motion';
import { NOTICE_TEXT, SYNC_TEXT, clockTime } from '../realtime/syncStatus';
import type { HubConnection } from '../store/deviceStore';
import { RippleRings } from './ui/RippleRings';

const HINT: Record<HubConnection, string> = {
  connecting: 'Connecting to the hub.',
  online: 'Connected to the hub; updates are live.',
  reconnecting: 'Connection to the hub lost; retrying automatically.',
  offline: 'This browser is offline; retrying when the network returns.',
  unauthenticated: 'Session ended; sign in again.',
};

export const STALE_TEXT = 'The data on screen may be out of date.';

/**
 * The one sync indicator in the header (FR-UI-07, ADR-0008 "Sync status"): Live with the last
 * sync time, Reconnecting with the attempt, Offline. It opens a panel with the details and
 * Resync now (reconnect + subscribe + snapshot).
 */
export function ConnectionIndicator() {
  const sync = useSyncStatus();
  const { resyncNow } = useServices();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const status = sync.connection;
  const dotRef = useRef<HTMLSpanElement>(null);

  // Anime.js owns the dot's motion: a gentle loop only while (re)connecting; it stops on any
  // state change, on unmount and while the tab is hidden. Reduced motion keeps it still.
  useEffect(() => {
    if (status !== 'connecting' && status !== 'reconnecting') return;
    return breathe(dotRef.current);
  }, [status]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const detail =
    status === 'online' && sync.syncedAt !== undefined
      ? `synced ${clockTime(sync.syncedAt)}`
      : status === 'reconnecting' && sync.attempt !== undefined
        ? `attempt ${sync.attempt}`
        : undefined;

  return (
    <div
      ref={rootRef}
      className="sync"
      data-status={status}
      data-stale={sync.stale ? 'true' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false);
          rootRef.current?.querySelector('button')?.focus();
        }
      }}
    >
      {status === 'reconnecting' && <RippleRings count={4} size={48} step={24} />}
      <button
        type="button"
        className={`conn conn--${status}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Hub connection: ${SYNC_TEXT[status]}${detail ? `, ${detail}` : ''}${
          sync.stale && status !== 'online' ? ', data may be out of date' : ''
        }`}
        title={HINT[status]}
        onClick={() => setOpen((o) => !o)}
      >
        <span ref={dotRef} className="conn__dot" aria-hidden="true" />
        <span>
          {SYNC_TEXT[status]}
          {detail && <span className="conn__detail"> · {detail}</span>}
          {sync.stale && status !== 'online' && <span className="conn__detail"> · stale</span>}
        </span>
      </button>
      {open && (
        <div id={panelId} className="sync__panel" role="group" aria-label="Sync status">
          <p>{HINT[status]}</p>
          <dl className="facts small">
            <div>
              <dt>Last synced</dt>
              <dd>{sync.syncedAt !== undefined ? clockTime(sync.syncedAt) : 'not yet'}</dd>
            </div>
            {status !== 'online' && sync.lostAt !== undefined && (
              <div>
                <dt>Not live since</dt>
                <dd>{clockTime(sync.lostAt)}</dd>
              </div>
            )}
            {status === 'reconnecting' && sync.attempt !== undefined && (
              <div>
                <dt>Reconnect attempt</dt>
                <dd>{sync.attempt}</dd>
              </div>
            )}
            {status === 'reconnecting' && sync.nextRetryAt !== undefined && (
              <div>
                <dt>Next retry</dt>
                <dd>{clockTime(sync.nextRetryAt)}</dd>
              </div>
            )}
          </dl>
          {sync.stale && status !== 'online' && <p className="warn-text small">{STALE_TEXT}</p>}
          <p className="muted small">
            Resync now reconnects to the hub and reloads every device, in case anything was missed.
          </p>
          <button
            type="button"
            className="btn-primary"
            disabled={sync.resyncing || status === 'unauthenticated'}
            onClick={resyncNow}
          >
            {sync.resyncing ? 'Resyncing…' : 'Resync now'}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Under the header: the short "Resynced: …" notice after a hub restart or a sequence gap, and the
 * stale warning once the hub has been out of reach for 10 s.
 */
export function SyncBanner() {
  const sync = useSyncStatus();
  const { sync: store, resyncNow } = useServices();
  const stale = sync.stale && sync.connection !== 'online';
  return (
    <div className="sync-banners" role="status" aria-live="polite">
      {sync.notice && (
        <div className="banner banner--info">
          <span>{NOTICE_TEXT[sync.notice.kind]}</span>
          <button
            type="button"
            className="toast__close"
            aria-label="Dismiss resync notice"
            onClick={() => store.dismissNotice()}
          >
            ×
          </button>
        </div>
      )}
      {stale && (
        <div className="banner banner--warn">
          <span>
            Not connected to the hub
            {sync.lostAt !== undefined ? ` since ${clockTime(sync.lostAt)}` : ''}. {STALE_TEXT}
          </span>
          <button type="button" disabled={sync.resyncing} onClick={resyncNow}>
            {sync.resyncing ? 'Resyncing…' : 'Resync now'}
          </button>
        </div>
      )}
    </div>
  );
}
