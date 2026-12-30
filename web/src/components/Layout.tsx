import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  useAuth,
  useCanManageAny,
  useDevices,
  useIsHubAdmin,
  useMemberships,
  useServices,
  useSyncStatus,
} from '../app/hooks';
import { activeOf } from '../app/network';
import { useActivityAccess, useForgetHiddenActivity } from '../app/useActivityAccess';
import { AccessNotices } from './AccessNotices';
import { useTheme } from '../lib/themeCore';
import { deferred, useIdlePreload, useOnceWanted } from '../lib/deferred';
import { ErrorBoundary } from './ErrorBoundary';
import { SyncBanner } from './ConnectionIndicator';
import { PendingEmail } from './accounts/PendingEmail';
import { MAIN_NAV, NETWORKS_NAV, navFor } from './shell/nav';
import { OrbitRail } from './shell/OrbitRail';
import { RouteTransition } from './shell/RouteTransition';
import { ScrollRestoration } from './shell/ScrollRestoration';
import { StatusCapsule } from './shell/StatusCapsule';
import { TabBar } from './shell/TabBar';
import { DOCK_QUERY, useMediaQuery } from './shell/useMediaQuery';
import { ToastViewport } from './ToastViewport';
import type { Command } from './widgets/commands';
import { PageLoadWarp } from './PageLoadWarp';

const palette = deferred(
  () => import('./widgets/CommandPalette'),
  (m) => m.CommandPalette,
);

export function Layout() {
  const { auth } = useServices();
  const { user } = useAuth();
  const sync = useSyncStatus();
  const devices = useDevices();
  const navigate = useNavigate();
  const { theme, toggle: toggleTheme } = useTheme();
  // Under 1024 px the shell is the floating dock plus the compact top bar.
  const phone = useMediaQuery(DOCK_QUERY);
  const [paletteOpen, setPaletteOpen] = useState(false);
  useIdlePreload(palette.preload);
  const paletteWanted = useOnceWanted(paletteOpen);
  const stale = sync.stale && sync.connection !== 'online';
  // Management entries only for those who may use them; the hub refuses anyone else.
  const hubAdmin = useIsHubAdmin();
  const manager = useCanManageAny();
  const memberships = useMemberships();
  const noNetwork = memberships !== undefined && activeOf(memberships).length === 0;
  const networks = (memberships?.length ?? 0) > 0;
  const activity = useActivityAccess().allowed;
  useForgetHiddenActivity();
  const nav = useMemo(
    () => navFor({ hubAdmin, manager, noNetwork, networks, activity }),
    [hubAdmin, manager, noNetwork, networks, activity],
  );
  const signOut = useCallback(() => void auth.logout(), [auth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Only real destinations and actions: pages, devices, theme, sign-out.
  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => void navigate(to);
    const main = noNetwork
      ? nav.main
      : [
          ...MAIN_NAV.filter(
            (p) => (manager || p.to !== '/devices/new') && (activity || p.to !== '/events'),
          ),
          ...(networks ? [NETWORKS_NAV] : []),
        ];
    const pages = [
      ...main,
      ...nav.admin,
      { to: '/account', label: 'Account', icon: 'user' as const },
    ];
    return [
      ...pages.map((p) => ({
        id: `page:${p.to}`,
        group: 'Pages',
        label: p.label,
        icon: p.icon,
        run: go(p.to),
      })),
      ...devices.map((d) => ({
        id: `device:${d.id}`,
        group: 'Devices',
        label: d.name,
        icon: 'device' as const,
        hint: d.status === 'online' ? 'Online' : d.status === 'offline' ? 'Offline' : 'Unknown',
        keywords: d.type,
        run: go(`/devices/${d.id}`),
      })),
      {
        id: 'action:theme',
        group: 'Actions',
        label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        icon: theme === 'dark' ? ('sun' as const) : ('moon' as const),
        run: toggleTheme,
      },
      {
        id: 'action:signout',
        group: 'Actions',
        label: 'Sign out',
        icon: 'logout' as const,
        run: signOut,
      },
    ];
  }, [activity, devices, manager, nav, navigate, networks, noNetwork, signOut, theme, toggleTheme]);

  const shellClass = phone ? 'app-shell app-shell--dock' : 'app-shell';
  return (
    <div className={shellClass}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <ScrollRestoration />
      <AccessNotices />
      <PageLoadWarp />
      {!phone && <OrbitRail nav={nav} />}
      <div className="app-shell__body">
        <StatusCapsule
          compact={phone}
          username={user?.username}
          onSearch={() => setPaletteOpen(true)}
          onSignOut={signOut}
        />
        <SyncBanner />
        <PendingEmail />
        <main
          id="main"
          className={stale ? 'content content--stale' : 'content'}
          tabIndex={-1}
          data-stale={stale ? 'true' : undefined}
        >
          <RouteTransition />
        </main>
      </div>
      {phone && <TabBar nav={nav} username={user?.username} onSignOut={signOut} />}
      {paletteWanted && (
        <ErrorBoundary variant="chart">
          <Suspense fallback={null}>
            <palette.Component
              open={paletteOpen}
              onClose={() => setPaletteOpen(false)}
              commands={commands}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      <ToastViewport />
    </div>
  );
}
