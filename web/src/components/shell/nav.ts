// Navigation model shared by the Orbit Rail, the mobile dock and the command palette.
// Layout adapted from PlaySync web/src/components/shell/nav.ts (owner's repository).
import type { IconName } from '../icons';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** Shown as a bottom tab on phones; the rest live in the More sheet. */
  tab?: boolean;
  end?: boolean;
  /** Reached from the command palette only (the Rail and dock list it elsewhere). */
  paletteOnly?: boolean;
}

/** Where the Devices destination lives: the explorer section of the Overview. */
export const DEVICES_HASH = '#devices';

/**
 * Overview and Devices share the `/` path, so NavLink cannot tell them apart. Devices is current
 * on the explorer anchor and on a device's own pages; Overview is current on `/` otherwise.
 */
export function isNavCurrent(
  item: Pick<NavItem, 'to'>,
  loc: { pathname: string; hash: string },
): boolean {
  const { pathname, hash } = loc;
  if (item.to === '/') return pathname === '/' && hash !== DEVICES_HASH;
  if (item.to === `/${DEVICES_HASH}`) {
    return (
      (pathname === '/' && hash === DEVICES_HASH) ||
      (/^\/devices\/[^/]+/.test(pathname) && !pathname.startsWith('/devices/new'))
    );
  }
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

const ALL_MAIN: readonly NavItem[] = [
  { to: '/', label: 'Overview', icon: 'grid', tab: true, end: true },
  { to: `/${DEVICES_HASH}`, label: 'Devices', icon: 'device', tab: true },
  { to: '/groups', label: 'Groups', icon: 'folder', tab: true },
  { to: '/events', label: 'Activity', icon: 'activity', tab: true },
  { to: '/connect', label: 'Connect a phone', icon: 'phone' },
  // "Add device" lives in the Devices section header; the palette lists it too.
  { to: '/devices/new', label: 'Add device', icon: 'plus', paletteOnly: true },
];

/** The hub refuses anyone else; these only hide what would be refused. */
export const HUB_NAV: NavItem = { to: '/admin/users', label: 'Users', icon: 'users' };
export const MANAGE_NAV: NavItem = { to: '/admin/user-groups', label: 'User groups', icon: 'lock' };
export const ADMIN_NAV: readonly NavItem[] = [HUB_NAV, MANAGE_NAV];
export const NETWORKS_NAV: NavItem = { to: '/networks', label: 'Networks', icon: 'hub' };
/** All an account in no network has to go to. */
export const WELCOME_NAV: NavItem = {
  to: '/welcome',
  label: 'Get started',
  icon: 'hub',
  tab: true,
};

export interface Nav {
  main: readonly NavItem[];
  admin: readonly NavItem[];
}

/** The destinations for one account: what it may open, and nothing that would be refused. */
export function navFor(who: {
  hubAdmin: boolean;
  manager: boolean;
  /** Memberships are known and none is active. */
  noNetwork: boolean;
  /** Memberships are known and there is at least one. */
  networks: boolean;
  /** False when no network in view shows this account its activity. */
  activity?: boolean;
}): Nav {
  const admin = [...(who.hubAdmin ? [HUB_NAV] : []), ...(who.manager ? [MANAGE_NAV] : [])];
  if (who.noNetwork) return { main: [WELCOME_NAV], admin };
  const items = who.activity === false ? NAV_ITEMS.filter((i) => i.to !== '/events') : NAV_ITEMS;
  return { main: who.networks ? [...items, NETWORKS_NAV] : items, admin };
}

/** Destinations for the command palette: every entry, including palette-only ones. */
export const MAIN_NAV: readonly NavItem[] = ALL_MAIN;

/** Destinations for the Rail and the phone dock. */
export const NAV_ITEMS: readonly NavItem[] = ALL_MAIN.filter((i) => !i.paletteOnly);

/**
 * Where a page stands in the navigation, top to bottom: a later one slides in from below, an
 * earlier one from above (design 22.2). "Add device" belongs with Devices.
 */
export function railIndex(loc: { pathname: string; hash: string }): number {
  const order = [...NAV_ITEMS, NETWORKS_NAV, { to: '/account' }, ...ADMIN_NAV];
  const at = order.findIndex((item) => isNavCurrent(item, loc));
  return at >= 0 ? at : order.findIndex((item) => item.to === `/${DEVICES_HASH}`);
}
