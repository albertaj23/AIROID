import type { EventType } from '@nexus/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CommandOutcomes, EventsOverTime, useRecentEvents } from '../components/charts';
import {
  EmptyState,
  EventGlyph,
  InlineError,
  LoadingSkeleton,
  RequiresCanvas,
} from '../components/states';
import '../styles/pages-b.css';
import { errorMessage } from '../api/errors';
import { useDevices, useGroups, useNetworkScope, useServices } from '../app/hooks';
import { useNetworkLabel } from '../components/networks/createTarget';
import { queryKeys } from '../app/services';
import { Journey } from '../components/journey/Journey';
import { HUB_KEY, UNGROUPED_KEY, laneKeyOf } from '../components/journey/journeyModel';
import { useJourneyNames, useLiveRefetch } from '../components/journey/useJourneyData';
import type { EventsQuery } from '../api/client';
import { EVENT_TYPES, absoluteTime, eventTypeText, relativeTime } from '../lib/format';
import { RippleLink } from '../components/ui/RippleLink';

const PAGE = 50;

/** FR-LOG-04: recent events, newest first, filterable by device and type. */
export function EventsPage() {
  const { api, now } = useServices();
  const devices = useDevices();
  const [params, setParams] = useSearchParams();
  const deviceId = params.get('deviceId') ?? undefined;
  const typeParam = params.get('type');
  const type = EVENT_TYPES.find((t) => t === typeParam);
  const groups = useGroups();
  const names = useJourneyNames();
  // `group` is a group id (sent to the server as `groupId`), or `ungrouped` / `hub`, which are
  // filtered here from the loaded events (ADR-0011, design 18.6).
  const groupParam = params.get('group') ?? undefined;
  const lane = groupParam === UNGROUPED_KEY || groupParam === HUB_KEY ? groupParam : undefined;
  // A group of a network the switcher hides is no filter at all.
  const groupId =
    groupParam && !lane && groups.some((g) => g.id === groupParam) ? groupParam : undefined;
  const networkId = useNetworkScope();
  const networkLabel = useNetworkLabel();
  const [chartBy, setChartBy] = useState<'type' | 'group'>('type');
  const q = useInfiniteQuery({
    queryKey: queryKeys.events({ deviceId, type, groupId, networkId }),
    queryFn: ({ pageParam, signal }) => {
      const query: EventsQuery = {
        limit: PAGE,
        before: pageParam,
        deviceId,
        type,
        groupId,
        networkId,
      };
      return api.listEvents(query, { signal });
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
  });
  useLiveRefetch(() => q.refetch());
  const recent = useRecentEvents(500);
  const loaded = q.data?.pages.flatMap((p) => p.items) ?? [];
  const items = lane ? loaded.filter((e) => laneKeyOf(e, names.index) === lane) : loaded;
  const nowMs = now();
  const filtered = Boolean(deviceId || type || groupParam);

  function setFilter(key: 'deviceId' | 'type' | 'group', value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <section className="page-b page-events" aria-labelledby="events-title">
      <div className="page-head">
        <h1 id="events-title">Events</h1>
        <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching}>
          {q.isFetching && !q.isFetchingNextPage ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {!q.isPending && !q.isError && items.length > 0 && (
        <section className="activity-journey" aria-label="Activity journey">
          <Journey
            key={`${deviceId ?? ''}|${type ?? ''}|${groupParam ?? ''}`}
            events={items}
            now={nowMs}
            laneHref={(key) => `/events?group=${encodeURIComponent(key)}`}
          />
        </section>
      )}
      {recent.data && recent.data.length > 0 && (
        <div className="chart-toggle" role="group" aria-label="Events chart breakdown">
          {(['type', 'group'] as const).map((by) => (
            <button
              key={by}
              type="button"
              aria-pressed={chartBy === by}
              onClick={() => setChartBy(by)}
            >
              {by === 'type' ? 'By type' : 'By group'}
            </button>
          ))}
        </div>
      )}
      <div className="activity-charts">
        {recent.isPending ? (
          <LoadingSkeleton label="Loading charts…" variant="chart" />
        ) : recent.data ? (
          <>
            <RequiresCanvas>
              <EventsOverTime events={recent.data} by={chartBy} />
              <CommandOutcomes events={recent.data} />
            </RequiresCanvas>
          </>
        ) : null}
      </div>
      <div className="filters" role="group" aria-label="Filter events">
        <label className="field">
          <span>Device</span>
          <select value={deviceId ?? ''} onChange={(e) => setFilter('deviceId', e.target.value)}>
            <option value="">All devices</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Type</span>
          <select value={type ?? ''} onChange={(e) => setFilter('type', e.target.value)}>
            <option value="">All types</option>
            {EVENT_TYPES.map((t: EventType) => (
              <option key={t} value={t}>
                {eventTypeText(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Group</span>
          <select value={groupParam ?? ''} onChange={(e) => setFilter('group', e.target.value)}>
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {[g.name, networkLabel(g.networkId)].filter(Boolean).join(' · ')}
              </option>
            ))}
            <option value={UNGROUPED_KEY}>Ungrouped</option>
            <option value={HUB_KEY}>Hub (no device)</option>
          </select>
        </label>
      </div>
      {q.isPending ? (
        <LoadingSkeleton label="Loading events…" rows={6} />
      ) : q.isError ? (
        <InlineError message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={filtered ? 'Nothing matches' : 'Quiet so far'}
          action={
            filtered ? (
              <button type="button" onClick={() => setParams({}, { replace: true })}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {filtered
            ? 'No events match these filters.'
            : 'Events appear here as devices report in and commands run.'}
        </EmptyState>
      ) : (
        <ol className="events">
          {items.map((e) => {
            const name = e.deviceId ? names.deviceNames.get(e.deviceId) : undefined;
            const gid = e.deviceId ? names.index.deviceGroup.get(e.deviceId) : undefined;
            const group = gid ? names.groupNames.get(gid) : undefined;
            const text = names.line(e);
            return (
              <li
                key={e.id}
                className={`event event--${e.type.replace('.', '-')}`}
                data-device={name || undefined}
              >
                <span className="event__glyph" title={eventTypeText(e.type)}>
                  <EventGlyph type={e.type} />
                  <span className="visually-hidden">{eventTypeText(e.type)}</span>
                </span>
                <span className="event__text">
                  {name && e.deviceId ? (
                    <RippleLink to={`/devices/${e.deviceId}`}>{text}</RippleLink>
                  ) : (
                    text
                  )}
                  {group && (
                    <span className="event__group" title={`Current group: ${group}`}>
                      {group}
                    </span>
                  )}
                </span>
                <time dateTime={e.timestamp} title={absoluteTime(e.timestamp)} className="muted">
                  {relativeTime(e.timestamp, nowMs)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
      {q.hasNextPage && (
        <button
          type="button"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
        >
          {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}
