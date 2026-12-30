/**
 * Who may see activity (contract 2.4.0). The hub decides; `canSeeActivity` on each of the account's
 * networks only tells the app what to hide.
 */
import type { MyNetwork } from '@nexus/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { activeOf } from './network';
import { queryKeys } from './services';
import { useApi, useMemberships, useNetworkScope, useStoreSnapshot } from './hooks';

/** The account's networks that hide their activity from it, and the ones in view. */
function useActivityNetworks() {
  const api = useApi();
  const memberships = useMemberships();
  const scope = useNetworkScope();
  const active = activeOf(memberships ?? []);
  const q = useQuery({
    queryKey: queryKeys.networks,
    queryFn: ({ signal }) => api.listNetworks({ signal }),
    enabled: active.length > 0,
  });
  const hidden = (q.data?.items ?? [])
    .filter((n) => n.canSeeActivity === false)
    .map((n) => n.id)
    .sort()
    .join(' ');
  const inView = active.filter((n) => !scope || n.id === scope).map((n) => n.id);
  return {
    // A hub that cannot say (an older one, or a failed request) still refuses what it must.
    ready: active.length === 0 || q.data !== undefined || q.isError,
    hidden,
    inView,
    items: q.data?.items,
  };
}

export function useActivityAccess() {
  const { ready, hidden, inView, items } = useActivityNetworks();
  const { byId } = useStoreSnapshot();
  const no = useMemo(() => new Set(hidden.split(' ')), [hidden]);
  const networkAllowed = useCallback((id: string | undefined) => !id || !no.has(id), [no]);
  /** Leaves out events of devices whose network hides its activity. */
  const visible = useCallback(
    <T extends { deviceId?: string | undefined }>(events: T[]): T[] =>
      hidden === ''
        ? events
        : events.filter((e) =>
            networkAllowed(e.deviceId ? byId[e.deviceId]?.networkId : undefined),
          ),
    [hidden, byId, networkAllowed],
  );
  const shown: MyNetwork[] = (items ?? []).filter(
    (n) => inView.includes(n.id) && networkAllowed(n.id),
  );
  return {
    ready,
    allowed: inView.length === 0 || inView.some((id) => !no.has(id)),
    networkAllowed,
    visible,
    /** The networks whose activity is on screen. */
    shown,
  };
}

/** Throws cached histories away as soon as a network stops showing them. Used once, by the shell. */
export function useForgetHiddenActivity(): void {
  const queryClient = useQueryClient();
  const { hidden } = useActivityNetworks();
  const before = useRef('');
  useEffect(() => {
    const newly = hidden.split(' ').some((id) => id && !before.current.includes(id));
    before.current = hidden;
    if (!newly) return;
    void queryClient.resetQueries({ queryKey: ['events'] });
    void queryClient.resetQueries({ queryKey: ['commands'] });
  }, [hidden, queryClient]);
}
