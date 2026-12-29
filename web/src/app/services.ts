import { WS_PATH, type CommandRecord } from '@nexus/contracts';
import { QueryClient } from '@tanstack/react-query';
import { createApiClient, type ApiClient } from '../api/client';
import { isApiError } from '../api/errors';
import { newIdempotencyKey } from '../lib/idempotency';
import { AuthController } from '../auth/authController';
import { watchMemberships, type Memberships } from './membershipNews';
import { NetworkScopeStore } from './networkScope';
import { ToastStore } from '../lib/toasts';
import {
  RealtimeClient,
  realtimeUrl,
  type RealtimeEnv,
  type Timers,
  type WebSocketCtor,
} from '../realtime/RealtimeClient';
import { SyncStatusStore } from '../realtime/syncStatus';
import { DeviceStore, type HubConnection } from '../store/deviceStore';

export interface ServicesOptions {
  fetch?: typeof fetch;
  WebSocket?: WebSocketCtor;
  timers?: Timers;
  random?: () => number;
  env?: RealtimeEnv;
  /** Wall clock in ms (relative times). */
  now?: () => number;
  location?: { protocol: string; host: string };
  /** React Query retries (off in tests). */
  retry?: boolean;
  /** New idempotency key per user action (CCR-REV-001). Injected in tests. */
  newIdempotencyKey?: () => string;
  /** Automatic retries of one command attempt after a network error or timeout. */
  commandRetry?: { retries: number; delayMs: (attempt: number) => number };
  /** Timeout of one POST /commands request (default 15 s). */
  commandTimeoutMs?: number;
}

/** Everything the UI needs, created once per app (or per test). */
export interface AppServices {
  api: ApiClient;
  store: DeviceStore;
  /** The network switcher's choice (WEB-010). */
  scope: NetworkScopeStore;
  /** News about the account's own memberships. */
  memberships: Memberships;
  auth: AuthController;
  toasts: ToastStore;
  queryClient: QueryClient;
  /** Sync status for the header indicator (ADR-0008). */
  sync: SyncStatusStore;
  now: () => number;
  /** Starts the realtime connection; returns a stop function. */
  startRealtime: () => () => void;
  /** Resync now: reconnect + subscribe + snapshot (no-op while signed out). */
  resyncNow: () => void;
  /** Announces a failed command once (from the POST response or command:result). */
  notifyCommand: (record: CommandRecord) => void;
  newIdempotencyKey: () => string;
  commandRetry: { retries: number; delayMs: (attempt: number) => number };
  /**
   * Devices and groups that disappeared because this account's access changed. Called as the
   * new snapshot lands, before React redraws.
   */
  onRevoked: (listener: (lost: Lost) => void) => () => void;
}

export interface Lost {
  devices: readonly { id: string; name: string }[];
  groups: readonly { id: string; name: string }[];
}

const FAILED = new Set(['failed', 'timed_out', 'rejected']);

export const queryKeys = {
  events: (filters: Record<string, string | undefined>) => ['events', filters] as const,
  commands: (deviceId: string) => ['commands', deviceId] as const,
  profiles: ['simulator-profiles'] as const,
  candidates: ['discovery-candidates'] as const,
  serverInfo: ['server-info'] as const,
  sessions: ['auth-sessions'] as const,
  users: ['users'] as const,
  accountEvents: ['account-events'] as const,
  userGroups: ['user-groups'] as const,
  me: ['auth-me'] as const,
  setup: ['auth-setup'] as const,
  networks: ['networks'] as const,
  networkMembers: (id: string) => ['network-members', id] as const,
  joinCode: (id: string) => ['join-code', id] as const,
  hubCodes: ['hub-codes'] as const,
  hubNetworks: ['hub-networks'] as const,
  accountLink: (kind: 'join' | 'reset', token: string) => ['account-link', kind, token] as const,
};

export function createServices(o: ServicesOptions = {}): AppServices {
  const timers: Timers = o.timers ?? {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>),
  };
  const now = o.now ?? (() => Date.now());
  const store = new DeviceStore();
  const auth = new AuthController();
  const sync = new SyncStatusStore(timers, now);
  const toasts = new ToastStore(timers);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: o.retry ?? 1, refetchOnWindowFocus: false, staleTime: 5_000 },
      mutations: { retry: false },
    },
  });
  const api = createApiClient({
    fetch: o.fetch,
    onUnauthorized: () => auth.sessionExpired(),
    commandTimeoutMs: o.commandTimeoutMs,
  });
  const revoked = new Set<(lost: Lost) => void>();
  /** `access.changed` arrived and its resnapshot has not landed yet. */
  let accessChanged = false;

  auth.attach(api, () => {
    accessChanged = false;
    store.reset();
    store.setConnection('connecting');
    sync.reset();
    queryClient.clear();
  });

  const notifyCommand = (record: CommandRecord) => {
    if (!FAILED.has(record.status)) return;
    const name = store.getSnapshot().byId[record.deviceId]?.name ?? 'a device';
    const reason = record.error?.message ?? record.status.replace('_', ' ');
    toasts.push('error', `Command on ${name} failed: ${reason}`, `cmd:${record.id}`);
  };

  /** GET /devices?include=state and /groups, merged under the version rule. */
  const loadSnapshot = async () => {
    const token = store.beginSnapshot();
    const [devices, groups] = await Promise.all([
      api.listDevices({ include: 'state' }),
      api.listGroups(),
    ]);
    const before = accessChanged ? store.getSnapshot() : undefined;
    if (!store.applySnapshot(token, devices.items, groups.items) || !before) return;
    accessChanged = false;
    const after = store.getSnapshot();
    const left = new Set(after.groups.map((g) => g.id));
    const lost: Lost = {
      devices: before.devices.filter((d) => !after.byId[d.id]),
      groups: before.groups.filter((g) => !left.has(g.id)),
    };
    for (const listener of revoked) listener(lost);
  };

  /** The running realtime client (one per signed-in session), for Resync now. */
  let current: RealtimeClient | null = null;
  /** A Resync now is in progress: its brief "reconnecting" must not raise the lost/back toasts. */
  let manual = false;

  const resyncNow = () => {
    if (!current) return;
    manual = true;
    sync.resyncStarted();
    current.resyncNow();
  };

  const startRealtime = () => {
    const loc = o.location ?? window.location;
    // Show data at once from REST (WEB-006 live check 1). The socket below still does its own
    // subscribe-then-snapshot on every (re)connect (ADR-0004); both merge by version, so the
    // order in which they land does not matter. A blocked socket no longer hides the data.
    void loadSnapshot().catch((e: unknown) => {
      if (isApiError(e) && e.status === 401) auth.sessionExpired();
      // Anything else: the realtime handshake retries the snapshot with its backoff.
    });
    let prev: HubConnection = store.getSnapshot().connection;
    const client = new RealtimeClient({
      url: realtimeUrl(loc, WS_PATH),
      WebSocket: o.WebSocket,
      timers,
      random: o.random,
      env: o.env,
      onStatus: (s) => {
        store.setConnection(s);
        sync.setConnection(s);
        if (manual) {
          if (s !== 'reconnecting' && s !== 'connecting') manual = false;
        } else if (prev === 'online' && (s === 'reconnecting' || s === 'offline')) {
          toasts.push('info', 'Connection to the hub lost. Reconnecting…');
        } else if (s === 'online' && (prev === 'reconnecting' || prev === 'offline')) {
          toasts.push('success', 'Reconnected to the hub.');
        }
        prev = s;
      },
      onRetry: (info) => sync.retry(info),
      onSynced: (reason) => {
        sync.synced(reason);
        // Role and access may have changed while the socket was away (ADR-0015).
        void auth.refreshUser();
      },
      // 4001: signed out elsewhere (password change, reset, revoked session); 401: expired.
      onUnauthenticated: (why) =>
        why === 'closed' ? auth.signedOutRemotely() : auth.sessionExpired(),
      sink: {
        reset: () => store.reset(),
        handle: (msg) => {
          store.applyMessage(msg);
          if (msg.type === 'access.changed') {
            accessChanged = true;
            store.discardSnapshots();
            auth.setAccess(msg.data.access);
            // Cached histories and admin lists may name what is hidden now.
            void queryClient.resetQueries();
          }
          // The hub's addresses changed (network up/down, BE-010): refresh "Connect a phone".
          if (msg.type === 'server:status') {
            void queryClient.invalidateQueries({ queryKey: queryKeys.serverInfo });
          }
          if (msg.type === 'command:result') {
            notifyCommand(msg.data.command);
            void queryClient.invalidateQueries({
              queryKey: queryKeys.commands(msg.data.command.deviceId),
            });
          }
        },
        snapshot: loadSnapshot,
      },
    });
    current = client;
    client.start();
    return () => {
      client.stop();
      if (current === client) current = null;
      manual = false;
    };
  };

  return {
    api,
    store,
    scope: new NetworkScopeStore(),
    memberships: watchMemberships(auth, queryClient, toasts),
    auth,
    toasts,
    queryClient,
    sync,
    now,
    startRealtime,
    resyncNow,
    notifyCommand,
    onRevoked: (listener) => {
      revoked.add(listener);
      return () => revoked.delete(listener);
    },
    newIdempotencyKey: o.newIdempotencyKey ?? (() => newIdempotencyKey()),
    // Two automatic retries of the same attempt, 1 s then 2 s apart.
    commandRetry: o.commandRetry ?? { retries: 2, delayMs: (n) => 1_000 * 2 ** n },
  };
}
