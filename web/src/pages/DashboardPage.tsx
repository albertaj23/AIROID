import type { UiDevice as Device } from '../api/tolerant';
import { useLocation, useSearchParams } from 'react-router';
import {
  useDevices,
  useDevicesLoaded,
  useGroups,
  useCanManageAny,
  useNoAccess,
} from '../app/hooks';
import { DeviceCard } from '../components/DeviceCard';
import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StatusBand } from '../components/overview/StatusBand';
import { Icon } from '../components/icons';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { deferred, useIdlePreload, useOnceWanted } from '../lib/deferred';
import { ExplorerFilters } from '../components/overview/ExplorerFilters';
import {
  NO_FILTER,
  countByCategory,
  filterDevices,
  isFiltering,
  parseShow,
  type ExplorerFilter,
} from '../components/overview/explorerFilter';
import { StageDock } from '../components/overview/StageDock';
import { groupCluster } from '../components/overview/clusterLayout';
import { useFocusSheet } from '../components/overview/useFocusSheet';
import { useMotionPreference } from '../lib/themeCore';
import { scrollToElement, scrollToY } from '../lib/scroll';
import '../components/overview/overview.css';
import { HubCard, RecentActivity } from '../components/OverviewPanels';
import { FeatureTour, type TourStep } from '../components/widgets/FeatureTour';
import { CATEGORIES, categoryOf } from '../lib/format';
import { countUpAll } from '../lib/motion';
import { useOverviewMotion } from '../components/overview/useOverviewMotion';
import { NavButton } from '../components/ui/NavButton';
import { NO_ACCESS_TEXT, NO_ACCESS_TITLE } from '../lib/accessText';

const sheet = deferred(
  () => import('../components/overview/FocusSheet'),
  (m) => m.FocusSheet,
);

const roomsView = deferred(
  () => import('../components/rooms/Rooms'),
  (m) => m.Rooms,
);

const totalsText = ([n = 0, on = 0]: number[]) => `${n} device${n === 1 ? '' : 's'}, ${on} online`;

const TOUR: readonly TourStep[] = [
  {
    target: '[data-tour="devices"]',
    title: 'Your devices live here',
    body: 'Every device on this hub shows up as a card with its status and latest values. Open one to control it.',
  },
  {
    target: '[data-tour="search"]',
    title: 'Jump anywhere',
    body: 'Search finds pages, devices and actions. Press Ctrl K (⌘K on a Mac) from any page.',
  },
  {
    target: '[data-tour="connection"]',
    title: 'Keep an eye on the hub',
    body: 'This shows whether updates are live. Open it to see the last sync and to resync now.',
  },
];

type GroupBy = 'type' | 'group';

interface Section {
  key: string;
  title: string;
  devices: Device[];
}

function byCategory(devices: readonly Device[]): Section[] {
  return CATEGORIES.map((c) => ({
    key: c.value,
    title: c.label,
    devices: devices.filter((d) => categoryOf(d) === c.value),
  })).filter((s) => s.devices.length > 0);
}

function byGroup(
  devices: readonly Device[],
  groups: readonly { id: string; name: string }[],
): Section[] {
  const sections: Section[] = groups.map((g) => ({
    key: g.id,
    title: g.name,
    devices: devices.filter((d) => d.groupIds.includes(g.id)),
  }));
  const known = new Set(groups.map((g) => g.id));
  const ungrouped = devices.filter((d) => !d.groupIds.some((id) => known.has(id)));
  if (ungrouped.length) sections.push({ key: '_none', title: 'Ungrouped', devices: ungrouped });
  return sections.filter((s) => s.devices.length > 0);
}

/** FR-UI-01/03: every registered device, grouped by category or by group. */
export function DashboardPage() {
  const devices = useDevices();
  const groups = useGroups();
  const loaded = useDevicesLoaded();
  const admin = useCanManageAny();
  const noAccess = useNoAccess();
  const [params, setParams] = useSearchParams();
  const groupBy: GroupBy = params.get('by') === 'group' ? 'group' : 'type';
  // Search, status and group are local; "Show" lives in the URL (?show=sensors).
  const [local, setLocal] = useState(NO_FILTER);
  const show = parseShow(params.get('show'));
  const filter = useMemo<ExplorerFilter>(() => ({ ...local, show }), [local, show]);
  // The shell scrolls to the top on a new history entry; changing a view option must not.
  const location = useLocation();
  const keepY = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const y = keepY.current;
    keepY.current = undefined;
    if (y !== undefined) scrollToY(y, { smooth: false });
  }, [location.key]);
  const pageRef = useRef<HTMLElement>(null);
  const { capture } = useOverviewMotion(pageRef, {
    loaded,
    viewKey: JSON.stringify([groupBy, filter]),
  });
  const setView = (key: 'by' | 'show', value: string | null) => {
    capture();
    keepY.current = window.scrollY;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };
  // `?room=` present (even empty) is the Rooms view; `null` goes back to All.
  const room = params.get('room');
  const setRoom = useCallback(
    (id: string | null) => {
      keepY.current = window.scrollY;
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id === null) next.delete('room');
          else next.set('room', id);
          return next;
        },
        // The state says whether an open sheet was pushed here: paging must not forget it.
        { replace: true, state: location.state },
      );
    },
    [setParams, location.state],
  );
  const setFilter = (next: ExplorerFilter) => {
    capture();
    setLocal({ ...next, show: null });
    if (next.show !== show) setView('show', next.show);
  };
  const visible = useMemo(() => filterDevices(devices, filter), [devices, filter]);
  const sections = groupBy === 'type' ? byCategory(visible) : byGroup(visible, groups);
  const counts = useMemo(() => countByCategory(devices), [devices]);
  const online = devices.filter((d) => d.status === 'online').length;
  const offline = devices.filter((d) => d.status === 'offline').length;
  const unknown = devices.length - online - offline;
  const totalsRef = useRef<HTMLParagraphElement>(null);
  const hasDevices = devices.length > 0;
  const { reduced } = useMotionPreference();
  const focus = useFocusSheet();
  // Unlike the Stage, the group sheet also opens for a group without members.
  const focusedGroup = useMemo(() => {
    const g = focus.groupFocusId ? groups.find((x) => x.id === focus.groupFocusId) : undefined;
    return g ? groupCluster(devices, g) : undefined;
  }, [devices, groups, focus.groupFocusId]);
  const focused =
    focus.focusId && !focus.groupFocusId ? devices.find((d) => d.id === focus.focusId) : undefined;
  const { clear: clearFocus } = focus;
  useIdlePreload(sheet.preload);
  useIdlePreload(roomsView.preload);
  const sheetWanted = useOnceWanted(Boolean(focused || focusedGroup));
  // A `?focus=` for a device or group the hub does not have (deleted, or a stale link) is dropped.
  useLayoutEffect(() => {
    if (loaded && focus.focusId && !focused && !focusedGroup) clearFocus();
  }, [loaded, focus.focusId, focused, focusedGroup, clearFocus]);
  const fromGroup = focus.fromGroupId ? groups.find((g) => g.id === focus.fromGroupId) : undefined;
  const openGroup = (id: string, key: string) => focus.open(`group:${id}`, key);
  const toExplorer = () => {
    const el = document.getElementById('devices');
    if (el) scrollToElement(el, { smooth: !reduced });
    el?.focus({ preventScroll: true });
  };

  // Totals count to the real numbers (reduced motion: written straight away).
  useLayoutEffect(() => {
    countUpAll(totalsRef.current, [devices.length, online], totalsText);
  }, [devices.length, online, hasDevices]);

  return (
    <section ref={pageRef} className="overview-page" aria-labelledby="dash-title">
      <h1 id="dash-title" className="visually-hidden">
        Devices
      </h1>
      <div className="segmented view-switch" role="group" aria-label="Overview view">
        <button type="button" aria-pressed={room === null} onClick={() => setRoom(null)}>
          All
        </button>
        <button
          type="button"
          aria-pressed={room !== null}
          onClick={() => room === null && setRoom('')}
        >
          Rooms
        </button>
      </div>
      <StageDock
        rooms={
          room === null ? undefined : (
            <div className="rooms-slot">
              <ErrorBoundary variant="chart">
                <Suspense fallback={<p role="status">Loading rooms…</p>}>
                  <roomsView.Component
                    devices={devices}
                    groups={groups}
                    loaded={loaded}
                    roomId={room}
                    onRoom={setRoom}
                    onOpen={focus.open}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          )
        }
        devices={devices}
        groups={groups}
        loaded={loaded}
        onOpen={focus.open}
        onOpenGroup={openGroup}
        onMore={toExplorer}
      />
      <div className="ov-band">
        <StatusBand devices={devices} />
        <HubCard />
        <RecentActivity />
      </div>
      <div className="ov-explorer" id="devices" tabIndex={-1} aria-labelledby="explorer-title">
        <div className="page-head">
          <h2 id="explorer-title">Device explorer</h2>
          <div className="page-head__tools">
            {admin && (
              <NavButton to="/devices/new" size="sm">
                Add device
              </NavButton>
            )}
            <div className="segmented" role="group" aria-label="Group devices by">
              {(['type', 'group'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={groupBy === g}
                  onClick={() => setView('by', g === 'type' ? null : g)}
                >
                  {g === 'type' ? 'Category' : 'Group'}
                </button>
              ))}
            </div>
          </div>
        </div>
        {!loaded && devices.length === 0 ? (
          <p role="status">Loading devices…</p>
        ) : devices.length === 0 ? (
          <div className="empty panel">
            <span className="empty__art" aria-hidden="true">
              <Icon name="hub" />
            </span>
            {admin ? (
              <>
                <h2>No devices yet</h2>
                <p>Add a simulated device or approve one found by discovery.</p>
                <NavButton to="/devices/new">Add a device</NavButton>
              </>
            ) : (
              <>
                <h2>{noAccess ? NO_ACCESS_TITLE : 'No devices yet'}</h2>
                <p>
                  {noAccess ? NO_ACCESS_TEXT : 'Ask an admin to add one to a group you can use.'}
                </p>
              </>
            )}
          </div>
        ) : (
          <div data-tour="devices">
            <FeatureTour steps={TOUR} storageKey="nexus-tour-dashboard" />
            {/* Written by countUpAll: always ends on the real counts. */}
            <p ref={totalsRef} className="totals" />
            {/* Counts from the device store only (UI-001): no health score, no trend. */}
            <dl className="summary" aria-label="Device summary">
              <div>
                <dt>Offline</dt>
                <dd>{offline}</dd>
              </div>
              <div>
                <dt>Unknown</dt>
                <dd>{unknown}</dd>
              </div>
              <div>
                <dt>Groups</dt>
                <dd>{groups.length}</dd>
              </div>
            </dl>
            <ExplorerFilters
              filter={filter}
              onChange={setFilter}
              counts={counts}
              groups={groups}
              shown={visible.length}
              total={devices.length}
            />
            {visible.length === 0 && (
              <div className="empty panel explorer-empty">
                <span className="empty__art" aria-hidden="true">
                  <Icon name="search" />
                </span>
                <h3>No devices match</h3>
                <p>
                  {isFiltering(filter)
                    ? 'Nothing loaded fits this search and these filters.'
                    : 'Nothing to show.'}
                </p>
                <button type="button" className="btn-primary" onClick={() => setFilter(NO_FILTER)}>
                  Clear filters
                </button>
              </div>
            )}
            <div className="device-sections">
              {sections.map((s) => (
                <section
                  key={s.key}
                  className="device-section"
                  aria-label={s.title}
                  // Sections sit side by side and grow with their card count (UI2-09 finding: one
                  // narrow card per category row left most of the width empty).
                  style={{ '--cards': Math.max(1, s.devices.length) } as React.CSSProperties}
                >
                  <h2>{s.title}</h2>
                  <div className="device-grid">
                    {s.devices.map((d) => (
                      <div key={d.id} className="device-cell" data-flip-id={d.id}>
                        <DeviceCard
                          device={d}
                          actions={
                            <button
                              type="button"
                              className="device-cell__focus"
                              aria-haspopup="dialog"
                              aria-label={`Quick view: ${d.name}`}
                              data-focus-key={`card:${d.id}`}
                              data-focus-id={d.id}
                              onClick={() => focus.open(d.id, `card:${d.id}`)}
                            >
                              Quick view
                            </button>
                          }
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
      {sheetWanted && (
        <ErrorBoundary variant="chart">
          <Suspense fallback={null}>
            <sheet.Component
              device={focused}
              group={focusedGroup}
              hubGroup={groups.find((g) => g.id === focus.groupFocusId)}
              onClose={focus.close}
              onOpenMember={focus.openMember}
              back={
                fromGroup
                  ? { name: fromGroup.name, go: () => focus.backToGroup(fromGroup.id) }
                  : undefined
              }
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </section>
  );
}
