import type { CommandRecord, Group } from '@nexus/contracts';
import type { UiDevice as Device } from '../api/tolerant';
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import type { AuthState } from '../auth/authController';
import type { Toast } from '../lib/toasts';
import type { SyncState } from '../realtime/syncStatus';
import type { HubConnection, StoreSnapshot } from '../store/deviceStore';
import type { AppServices } from './services';
import { activeOf, canManage, managedOf, membershipsOf } from './network';
import { ALL_NETWORKS } from './networkScope';

export const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('useServices must be used inside <AppProviders>');
  return s;
}

export function useApi() {
  return useServices().api;
}

export function useStoreSnapshot(): StoreSnapshot {
  const { store } = useServices();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/** The account's memberships; `undefined` until the hub has said. */
export function useMemberships() {
  return membershipsOf(useAuth().access);
}

/**
 * The network the switcher is showing, or `undefined` for all of them. A choice that is no longer
 * one of the account's networks (or that is its only one) means all.
 */
export function useNetworkScope(): string | undefined {
  const { scope } = useServices();
  const { user, access } = useAuth();
  const get = () => (user ? scope.get(user.id) : ALL_NETWORKS);
  const choice = useSyncExternalStore(scope.subscribe, get, get);
  const active = activeOf(membershipsOf(access) ?? []);
  return active.length > 1 && active.some((n) => n.id === choice) ? choice : undefined;
}

/**
 * Whether something of `networkId` is on screen: it belongs to one of the account's networks (so a
 * removed member's data goes at once) and to the chosen one.
 */
export function useInView(): (item: { networkId?: string | undefined }) => boolean {
  const list = useMemberships();
  const scope = useNetworkScope();
  const key = list
    ? activeOf(list)
        .map((n) => n.id)
        .join(' ')
    : undefined;
  return useMemo(() => {
    const mine = key === undefined ? undefined : new Set(key.split(' '));
    return ({ networkId }) =>
      networkId === undefined ||
      mine === undefined ||
      (mine.has(networkId) && (!scope || networkId === scope));
  }, [key, scope]);
}

/** The devices in view, in registration order, with merged live state. */
export function useDevices(): readonly Device[] {
  const { devices } = useStoreSnapshot();
  const inView = useInView();
  return useMemo(() => {
    const shown = devices.filter(inView);
    return shown.length === devices.length ? devices : shown;
  }, [devices, inView]);
}

/** A device by id, whatever the switcher shows (its own page says so when it is hidden). */
export function useDevice(id: string | undefined): Device | undefined {
  const snap = useStoreSnapshot();
  const list = useMemberships();
  const device = id ? snap.byId[id] : undefined;
  if (!device?.networkId || !list) return device;
  return list.some((n) => n.id === device.networkId && n.status === 'active') ? device : undefined;
}

export function useGroups(): readonly Group[] {
  const { groups } = useStoreSnapshot();
  const inView = useInView();
  return useMemo(() => {
    const shown = groups.filter(inView);
    return shown.length === groups.length ? groups : shown;
  }, [groups, inView]);
}

/** True once the first device snapshot has arrived. */
export function useDevicesLoaded(): boolean {
  return useStoreSnapshot().loaded;
}

export function useCommandRecord(id: string | undefined): CommandRecord | undefined {
  const snap = useStoreSnapshot();
  return id ? snap.commands[id] : undefined;
}

/** Hub connection status for the global indicator (FR-UI-07). */
export function useConnectionStatus(): HubConnection {
  return useStoreSnapshot().connection;
}

export function useAuth(): AuthState {
  const { auth } = useServices();
  return useSyncExternalStore(auth.subscribe, auth.getSnapshot, auth.getSnapshot);
}

/** Runs the hub: accounts, account events, hub codes, the list of networks (never devices). */
export function useIsHubAdmin(): boolean {
  return useAuth().user?.role === 'admin';
}

/**
 * Whether to offer management of something in `networkId`. Convenience only: the hub refuses
 * anyone who does not administer that network, the hub's owner included.
 */
export function useManagePredicate(): (networkId: string | undefined) => boolean {
  const { user, access } = useAuth();
  return useMemo(
    () => (networkId: string | undefined) => canManage(user, access, networkId),
    [user, access],
  );
}

export function useCanManage(networkId: string | undefined): boolean {
  return useManagePredicate()(networkId);
}

/** The administered networks in view: what something new can be created in. */
export function useManagedNetworks() {
  const list = useMemberships();
  const scope = useNetworkScope();
  return useMemo(
    () => managedOf(list ?? []).filter((n) => !scope || n.id === scope),
    [list, scope],
  );
}

/** Whether any network in view is administered: add buttons, the New group zone, admin pages. */
export function useCanManageAny(): boolean {
  const { user, access } = useAuth();
  const managed = useManagedNetworks();
  return membershipsOf(access) ? managed.length > 0 : canManage(user, access, undefined);
}

/** Someone who administers nothing in view and has not been granted any device group there. */
export function useNoAccess(): boolean {
  const { access } = useAuth();
  const manages = useCanManageAny();
  const groups = useGroups();
  if (access === undefined) return false;
  if (!access.networks) return !access.admin && access.deviceGroupIds.length === 0;
  return !manages && groups.length === 0;
}

export function useToasts(): readonly Toast[] {
  const { toasts } = useServices();
  return useSyncExternalStore(toasts.subscribe, toasts.getSnapshot, toasts.getSnapshot);
}

/** The sync status behind the header indicator (ADR-0008). */
export function useSyncStatus(): SyncState {
  const { sync } = useServices();
  return useSyncExternalStore(sync.subscribe, sync.getSnapshot, sync.getSnapshot);
}
