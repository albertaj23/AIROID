/** A two-network hub for the WEB-010 tests, built from the contract fixtures. */
import type { Access, NetworkMembership, User } from '@nexus/contracts';
import { api, http, HttpResponse } from '../mocks/handlers';
import { fixture } from '../mocks/fixtures';
import { server } from '../mocks/server';

export const HOME = 'net_01JF8Z3W5Q9V2K7M4N6P8R0001';
export const LAKE = 'net_01JF8Z3W5Q9V2K7M4N6P8R0002';
export const LIGHT = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001';
export const SENSOR = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0002';

export const member = (
  id: string,
  name: string,
  role: 'admin' | 'member' = 'member',
  status: 'active' | 'pending' = 'active',
): NetworkMembership => ({ id, name, role, status });

export const homeAdmin = member(HOME, 'Home', 'admin');
export const lakeMember = member(LAKE, 'Lake house', 'member');
export const lakeAdmin = member(LAKE, 'Lake house', 'admin');

export const accessFor = (networks: NetworkMembership[]): Access => ({
  admin: networks.some((n) => n.role === 'admin' && n.status === 'active'),
  deviceGroupIds: [],
  networks,
});

type Items = { items: Record<string, unknown>[] };

/** Signs in an account with these memberships; devices and groups are split between the two. */
export function world(networks: NetworkMembership[], userRole: 'admin' | 'member' = 'member') {
  const me = fixture<{ user: User; session: unknown }>('MeResponse.basic');
  const user: User = { ...me.user, username: 'nia', role: userRole };
  const current = { networks };
  const mine = () =>
    new Set(current.networks.filter((n) => n.status === 'active').map((n) => n.id));
  const devices = fixture<Items>('DeviceListResponse.with_state').items.map((d, i) => ({
    ...d,
    networkId: i === 0 ? HOME : LAKE,
  }));
  const groups = fixture<Items>('GroupListResponse.basic').items.map((g, i) => ({
    ...g,
    networkId: i === 0 ? HOME : LAKE,
  }));
  const only = (items: { networkId: string }[]) => items.filter((x) => mine().has(x.networkId));
  server.use(
    http.get(api('/auth/me'), () =>
      HttpResponse.json({ ...me, user, access: accessFor(current.networks) }),
    ),
    http.get(api('/networks'), () =>
      HttpResponse.json({
        items: current.networks.map((n) => ({
          ...fixture<Items>('NetworkList.basic').items[0]!,
          ...n,
        })),
      }),
    ),
    http.get(api('/devices'), () => HttpResponse.json({ items: only(devices) })),
    http.get(api('/groups'), () => HttpResponse.json({ items: only(groups) })),
  );
  return {
    user,
    /** What GET /auth/me says from now on. */
    set(next: NetworkMembership[]) {
      current.networks = next;
    },
  };
}

export const hubError = (
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
  headers?: Record<string, string>,
) =>
  HttpResponse.json(
    { error: { code, message, ...(details ? { details } : {}), requestId: 'req-1' } },
    { status, ...(headers ? { headers } : {}) },
  );
