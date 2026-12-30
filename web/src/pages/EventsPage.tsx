import { EventType, type EventPage, type EventRecord } from '@nexus/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { EventsQuery } from '../api/client';
import { errorMessage } from '../api/errors';
import { useDevices, useGroups, useNetworkScope, useServices } from '../app/hooks';
import { queryKeys } from '../app/services';
import { useActivityAccess } from '../app/useActivityAccess';
import { ActivityRow } from '../components/activity/ActivityRow';
import { LastHour } from '../components/activity/LastHour';
import { WhoCanSeeLabel } from '../components/activity/WhoCanSeeLabel';
import { ErrorBoundary } from '../components/ErrorBoundary';
import {
  HUB_KEY,
  UNGROUPED_KEY,
  laneKeyOf,
  type LaneIndex,
} from '../components/journey/journeyModel';
import {
  useAnnouncer,
  useFreshEvents,
  useJourneyNames,
  useLiveRefetch,
} from '../components/journey/useJourneyData';
import { useNetworkLabel } from '../components/networks/createTarget';
import { EmptyState, InlineError, LoadingSkeleton } from '../components/states';
import { buildLines, groupDays, type Line } from '../lib/activity/feed';
import { describeActivity, type Category } from '../lib/activity/sentence';
import { eventTypeText } from '../lib/format';
import '../styles/pages-b.css';
import '../styles/activity.css';

const Trends = lazy(() => import('../components/activity/Trends'));

const PAGE = 50;

const CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'device', label: 'Devices' },
  { id: 'problem', label: 'Problems' },
  { id: 'people', label: 'By people' },
] as const;

/** FR-LOG-04: what happened, newest first, in plain words and grouped by day. */
export function EventsPage() {
  const access = useActivityAccess();
  if (!access.ready)
    return (
      <section className="page-b page-events" aria-labelledby="events-title">
        <h1 id="events-title">Activity</h1>
        <LoadingSkeleton label="Loading activity…" rows={6} />
      </section>
    );
  if (!access.allowed)
    return (
      <section className="page-b page-events" aria-labelledby="events-title">
        <h1 id="events-title">Activity</h1>
        <p>Only some people can see activity here. Ask an admin of the network if you need it.</p>
      </section>
    );
  return <Feed />;
}

function Feed() {
  const { api, now } = useServices();
  const access = useActivityAccess();
  const devices = useDevices();
  const groups = useGroups();
  const names = useJourneyNames();
  const { index, context: nameContext } = names;
  const [params, setParams] = useSearchParams();
  const deviceId = params.get('deviceId') ?? undefined;
  const typeParam = params.get('type');
  const type = EventType.options.find((t) => t === typeParam);
  const chip = CHIPS.find((c) => c.id === params.get('show'))?.id ?? 'all';
  // `group` is a group id (sent to the server as `groupId`), or `ungrouped` / `hub`, which are
  // filtered here from the loaded events (ADR-0011, design 18.6).
  const groupParam = params.get('group') ?? undefined;
  const lane = groupParam === UNGROUPED_KEY || groupParam === HUB_KEY ? groupParam : undefined;
  // A group of a network the switcher hides is no filter at all.
  const groupId =
    groupParam && !lane && groups.some((g) => g.id === groupParam) ? groupParam : undefined;
  const networkId = useNetworkScope();
  const networkLabel = useNetworkLabel();
  const [filtersOpen, setFiltersOpen] = useState(Boolean(deviceId || groupParam));
  const [trends, setTrends] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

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

  const { visible } = access;
  const items = useLoadedEvents(q.data?.pages, lane, index, visible);
  // With only state changes loaded, whether an app caused them cannot be told.
  const alone = type === 'device.state_changed';
  const context = useCallback(
    (e: EventRecord) => ({ ...nameContext(e), alone }),
    [nameContext, alone],
  );
  const lines = useMemo(() => buildLines(items, context), [items, context]);
  const categories = useMemo(() => {
    const of = new Map<Line, Category[]>();
    for (const l of lines) of.set(l, describeActivity(l.event, context(l.event)).categories);
    return of;
  }, [lines, context]);
  const shown = chip === 'all' ? lines : lines.filter((l) => categories.get(l)!.includes(chip));
  const problems = lines.filter((l) => categories.get(l)!.includes('problem')).length;
  const nowMs = now();
  const days = groupDays(shown, nowMs);
  const narrowed = chip !== 'all' || Boolean(deviceId || type || groupParam);
  const byId = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices]);
  const only = access.shown.length === 1 ? access.shown[0] : undefined;

  const message = useNewLines(items, lines, names.line);

  function set(key: 'deviceId' | 'group' | 'show' | 'type', value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  function toggle(line: Line) {
    // Kept by event, so a line stays open when a newer change or an older page joins it.
    setOpened((was) => {
      const next = new Set(was);
      const open = line.events.some((e) => next.has(e.id));
      for (const e of line.events) {
        if (open) next.delete(e.id);
        else next.add(e.id);
      }
      return next;
    });
  }

  return (
    <section className="page-b page-events" aria-labelledby="events-title">
      <div className="activity-head">
        <div>
          <h1 id="events-title">Activity</h1>
          <p className="muted">
            {only ? `What happened at ${only.name}, newest first.` : 'What happened, newest first.'}
          </p>
        </div>
        {only && <WhoCanSeeLabel network={only} />}
      </div>

      <section className="panel lasthour" aria-labelledby="lasthour-title">
        <h2 id="lasthour-title">The last hour</h2>
        {q.isPending ? (
          <LoadingSkeleton label="Loading the last hour…" rows={2} />
        ) : (
          <LastHour lines={lines} names={names} devices={byId} now={nowMs} />
        )}
      </section>

      <div className="activity-tools" role="group" aria-label="Show">
        {CHIPS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="filter-chip"
            aria-pressed={chip === c.id}
            onClick={() => set('show', c.id === 'all' ? '' : c.id)}
          >
            {c.label}
            {c.id === 'problem' && problems > 0 && (
              <span className="filter-chip__n"> {problems}</span>
            )}
          </button>
        ))}
        <button
          type="button"
          className="filter-chip activity-tools__filter"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((o) => !o)}
        >
          Filter
        </button>
      </div>
      {filtersOpen && (
        <div className="panel activity-filters" role="group" aria-label="Filter activity">
          <label className="field">
            <span>Device</span>
            <select value={deviceId ?? ''} onChange={(e) => set('deviceId', e.target.value)}>
              <option value="">All devices</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Room</span>
            <select value={groupParam ?? ''} onChange={(e) => set('group', e.target.value)}>
              <option value="">All rooms</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {[g.name, networkLabel(g.networkId)].filter(Boolean).join(' · ')}
                </option>
              ))}
              <option value={UNGROUPED_KEY}>Not in a room</option>
              <option value={HUB_KEY}>The hub itself</option>
            </select>
          </label>
        </div>
      )}
      {type && (
        <p className="activity-only">
          Only showing: {eventTypeText(type)}.{' '}
          <button type="button" onClick={() => set('type', '')}>
            Show every kind
          </button>
        </p>
      )}

      {q.isPending ? (
        <LoadingSkeleton label="Loading activity…" rows={6} />
      ) : q.isError && !q.data ? (
        <InlineError message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : shown.length === 0 ? (
        <EmptyState
          title={narrowed ? 'Nothing matches' : 'Quiet so far'}
          action={
            narrowed ? (
              <button type="button" onClick={() => setParams({}, { replace: true })}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {!narrowed
            ? 'Things that happen to your devices appear here.'
            : q.hasNextPage
              ? 'Nothing like this in what is loaded so far.'
              : 'Nothing like this has happened.'}
        </EmptyState>
      ) : (
        days.map((day, i) => {
          // The oldest day may go on in a page that is not loaded yet.
          const whole = !narrowed && !(q.hasNextPage && i === days.length - 1);
          const n = day.lines.length;
          return (
            <section className="activity-day" key={day.key} aria-labelledby={`day-${day.key}`}>
              <div className="activity-day__head">
                <h2 id={`day-${day.key}`}>{day.label}</h2>
                <span className="muted">
                  {whole ? `${n} ${n === 1 ? 'thing' : 'things'} happened` : `${n} shown`}
                </span>
              </div>
              <ol className="panel activity-list">
                {day.lines.map((line) => (
                  <ActivityRow
                    key={line.key}
                    line={line}
                    context={context(line.event)}
                    device={line.event.deviceId ? byId.get(line.event.deviceId) : undefined}
                    open={line.events.some((e) => opened.has(e.id))}
                    onToggle={() => toggle(line)}
                  />
                ))}
              </ol>
            </section>
          );
        })
      )}
      {q.hasNextPage && (
        <button
          type="button"
          className="activity-load"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
        >
          {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}

      <details className="panel trends" onToggle={(e) => setTrends(e.currentTarget.open)}>
        <summary>
          Trends <span className="muted">How busy the week was</span>
        </summary>
        {trends && (
          <ErrorBoundary variant="chart">
            <Suspense fallback={<LoadingSkeleton label="Loading charts…" variant="chart" />}>
              <Trends />
            </Suspense>
          </ErrorBoundary>
        )}
      </details>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {message}
      </div>
    </section>
  );
}

/** The loaded events that are on screen; the same list until something it is made from changes. */
function useLoadedEvents(
  pages: readonly EventPage[] | undefined,
  lane: string | undefined,
  index: LaneIndex,
  visible: (events: EventRecord[]) => EventRecord[],
): EventRecord[] {
  return useMemo(() => {
    const loaded = visible(pages?.flatMap((p) => p.items) ?? []);
    return lane ? loaded.filter((e) => laneKeyOf(e, index) === lane) : loaded;
  }, [pages, lane, index, visible]);
}

/** Says new lines to a screen reader, at most once every few seconds. */
function useNewLines(
  items: Parameters<typeof useFreshEvents>[0],
  lines: readonly Line[],
  words: ReturnType<typeof useJourneyNames>['line'],
): string {
  const { incoming } = useFreshEvents(items);
  const { message, announce } = useAnnouncer();
  const said = useRef<string[]>([]);
  useEffect(() => {
    if (incoming.length === 0 || said.current === incoming) return;
    said.current = incoming;
    const fresh = new Set(incoming);
    const news = lines
      .filter((l) => fresh.has(l.event.id))
      .reverse()
      .map((l) => words(l.event));
    if (news.length) announce(news);
  }, [incoming, lines, words, announce]);
  return message;
}
