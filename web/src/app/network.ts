/**
 * The account's networks, as the UI sees them (contract 2.2.0, ADR-0016). Pure rules only: what
 * an account may manage, which network the switcher shows, and where an account with no network
 * belongs. The hub decides what is really allowed; these only hide what it would refuse.
 */
import type { Access, NetworkMembership, User } from '@nexus/contracts';

/** `undefined` until GET /auth/me (or a hub older than 2.2.0) has told us. */
export function membershipsOf(access: Access | undefined): NetworkMembership[] | undefined {
  return access?.networks;
}

export const activeOf = (list: readonly NetworkMembership[]): NetworkMembership[] =>
  list.filter((n) => n.status === 'active');

export const managedOf = (list: readonly NetworkMembership[]): NetworkMembership[] =>
  list.filter((n) => n.status === 'active' && n.role === 'admin');

/** May this account manage things of `networkId`? An object without one: any administered. */
export function canManage(
  user: User | undefined,
  access: Access | undefined,
  networkId: string | undefined,
): boolean {
  const list = membershipsOf(access);
  // Memberships not known yet: what the hub said before networks existed (ADR-0015).
  if (!list) return user?.role === 'admin' && access?.admin !== false;
  const managed = managedOf(list);
  return networkId === undefined ? managed.length > 0 : managed.some((n) => n.id === networkId);
}

export const WELCOME = '/welcome';

/** True when the account is known to be in no network (a pending request does not count). */
export function hasNoNetwork(access: Access | undefined): boolean {
  const list = membershipsOf(access);
  return list !== undefined && activeOf(list).length === 0;
}

/**
 * The one routing decision for networks. An account in no network has nothing to look at, so it
 * belongs on the welcome screen, except on the pages that are about the account or the hub.
 */
export function belongsOnWelcome(
  pathname: string,
  user: User | undefined,
  access: Access | undefined,
): boolean {
  if (!hasNoNetwork(access)) return false;
  if (pathname === '/account') return false;
  return !(user?.role === 'admin' && pathname === '/admin/users');
}
