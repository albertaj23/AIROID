import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../api/errors';
import { useNetworkScope, useServices, useSyncStatus } from '../app/hooks';
import { queryKeys } from '../app/services';
import { useActivityAccess } from '../app/useActivityAccess';
import { withoutEchoes } from '../lib/activity/feed';
import { isLoopbackUrl } from '../lib/connectLink';
import { absoluteTime, durationText } from '../lib/format';
import { SYNC_TEXT } from '../realtime/syncStatus';
import { STALE_TEXT } from './ConnectionIndicator';
import { Journey } from './journey/Journey';
import { PANEL_EVENTS, PANEL_WINDOW_MS } from './journey/journeyModel';
import { useJourneyNames, useLiveRefetch } from './journey/useJourneyData';
import { CopyButton } from './widgets/CopyButton';
import { NavButton } from './ui/NavButton';

/**
 * Overview "Hub" card (UI-001, FRONTEND_ARCHITECTURE §Overview 3): only what GET /server/info
 * returns (version, uptime from startedAt, URLs) plus this browser's own sync state. The two are
 * kept apart: the hub answering a request is not the same fact as live updates in this tab.
 */
export function HubCard() {
  const { api, now } = useServices();
  const sync = useSyncStatus();
  const info = useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: ({ signal }) => api.getServerInfo({ signal }),
  });
  const stale = sync.stale && sync.connection !== 'online';
  const urls = info.data?.urls ?? [];
  const lanUrls = urls.filter((u) => !isLoopbackUrl(u));

  return (
    <section className="panel overview-card" aria-labelledby="hub-card-title">
      <h2 id="hub-card-title">Hub</h2>
      <dl className="facts">
        <div>
          <dt>This browser</dt>
          <dd data-sync={sync.connection}>
            {SYNC_TEXT[sync.connection]}
            {stale && <span className="warn-text"> · stale</span>}
          </dd>
        </div>
        {info.isPending ? null : info.isError ? null : (
          <>
            <div>
              <dt>Version</dt>
              <dd className="mono">{info.data.version}</dd>
            </div>
            <div>
              <dt>Uptime</dt>
              <dd>
                <span title={`Started ${absoluteTime(info.data.startedAt)}`}>
                  {durationText(now() - Date.parse(info.data.startedAt))}
                </span>
              </dd>
            </div>
            <div>
              <dt>LAN mode</dt>
              <dd>{info.data.lan ? 'On' : 'Off'}</dd>
            </div>
          </>
        )}
      </dl>
      {stale && <p className="warn-text small">{STALE_TEXT}</p>}
      {info.isPending ? (
        <p role="status">Loading hub info…</p>
      ) : info.isError ? (
        <div role="alert" className="error">
          <p>Could not load hub info: {errorMessage(info.error)}</p>
          <button type="button" onClick={() => void info.refetch()} disabled={info.isFetching}>
            {info.isFetching ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      ) : (
        <>
          <h3 className="small muted">Addresses</h3>
          {urls.length === 0 ? (
            <p className="muted small">The hub reported no addresses.</p>
          ) : (
            <ul className="url-list">
              {urls.map((u) => (
                <li key={u}>
                  <span className="mono">{u}</span>
                  <CopyButton text={u} label={`Copy address ${u}`} />
                </li>
              ))}
            </ul>
          )}
          {!info.data.lan ? (
            <p className="muted small">LAN mode is off, so only this computer can reach the hub.</p>
          ) : (
            lanUrls.length > 0 && (
              <p>
                <NavButton to="/connect" size="sm">
                  Connect a phone
                </NavButton>
              </p>
            )
          )}
          <p className="muted small">
            As of{' '}
            <time dateTime={new Date(info.dataUpdatedAt).toISOString()}>
              {new Date(info.dataUpdatedAt).toLocaleTimeString()}
            </time>
          </p>
        </>
      )}
    </section>
  );
}

/**
 * Overview "Recent activity": the activity journey (design 18.5) over the latest real events from
 * GET /events. Shows the last 30 minutes or the last 20 events, whichever is fewer; older ones
 * compact into each lane's trail. Refetches (throttled) when the realtime store reports a change.
 */
export function RecentActivity() {
  const access = useActivityAccess();
  // Someone who may not see activity does not get the card, or the request behind it.
  return access.ready && access.allowed ? <RecentActivityCard /> : null;
}

function RecentActivityCard() {
  const names = useJourneyNames();
  const visible = useActivityAccess().visible;
  const { api, now } = useServices();
  const networkId = useNetworkScope();
  const q = useQuery({
    queryKey: queryKeys.events({ recent: 'journey', limit: String(PANEL_EVENTS), networkId }),
    queryFn: ({ signal }) => api.listEvents({ limit: PANEL_EVENTS, networkId }, { signal }),
  });
  useLiveRefetch(() => q.refetch());

  return (
    <section className="panel overview-card overview-journey" aria-labelledby="recent-title">
      <div className="overview-card__head">
        <h2 id="recent-title">Recent activity</h2>
        <NavButton to="/events" size="sm">
          All activity
        </NavButton>
      </div>
      {q.isPending ? (
        <p role="status">Loading recent events…</p>
      ) : q.isError && !q.data ? (
        <div role="alert" className="error">
          <p>Could not load recent events: {errorMessage(q.error)}</p>
          <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching}>
            {q.isFetching ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      ) : q.data!.items.length === 0 ? (
        <p className="muted">No events recorded yet.</p>
      ) : (
        <Journey
          events={withoutEchoes(visible(q.data!.items), names.context)}
          now={now()}
          windowMs={PANEL_WINDOW_MS}
          laneHref={(lane) => `/events?group=${encodeURIComponent(lane)}`}
        />
      )}
    </section>
  );
}
