/**
 * What changes when the account's memberships change (GET /auth/me, `access.changed`): cached
 * answers that named a lost network are thrown away, and the person is told what happened.
 */
import type { NetworkMembership } from '@nexus/contracts';
import type { QueryClient } from '@tanstack/react-query';
import type { AuthController } from '../auth/authController';
import type { ToastStore } from '../lib/toasts';

export interface MembershipNews {
  kind: 'approved' | 'turned-down' | 'removed';
  message: string;
}

export function watchMemberships(
  auth: AuthController,
  queryClient: QueryClient,
  toasts: ToastStore,
) {
  let seen: { userId: string; list: NetworkMembership[] } | undefined;
  /** Networks this account is leaving or deleting itself: no "you were removed" for those. */
  const expected = new Set<string>();
  const listeners = new Set<(news: MembershipNews) => void>();

  const tell = (kind: MembershipNews['kind'], message: string) => {
    toasts.push(kind === 'approved' ? 'success' : 'info', message);
    for (const l of listeners) l({ kind, message });
  };

  auth.subscribe(() => {
    const { status, user, access } = auth.getSnapshot();
    if (status !== 'authenticated' || !user) {
      seen = undefined;
      expected.clear();
      return;
    }
    const list = access?.networks;
    if (!list) return;
    const before = seen?.userId === user.id ? seen.list : undefined;
    seen = { userId: user.id, list };
    if (!before) return;
    let lost = false;
    for (const old of before) {
      const now = list.find((n) => n.id === old.id);
      if (now) {
        if (old.status === 'pending' && now.status === 'active')
          tell('approved', `You are in ${now.name} now.`);
        if (old.role === 'admin' && now.role !== 'admin') lost = true;
        continue;
      }
      lost = true;
      if (expected.delete(old.id)) continue;
      if (old.status === 'pending')
        tell('turned-down', `Your request to join ${old.name} was turned down.`);
      else tell('removed', `You are no longer in ${old.name}.`);
    }
    if (lost) void queryClient.resetQueries();
  });

  return {
    /** Runs the account's own leave or delete; refused, a later loss is news again. */
    async expectLoss<T>(networkId: string, action: () => Promise<T>): Promise<T> {
      expected.add(networkId);
      try {
        return await action();
      } catch (e) {
        expected.delete(networkId);
        throw e;
      }
    },
    subscribe: (l: (news: MembershipNews) => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}
export type Memberships = ReturnType<typeof watchMemberships>;
