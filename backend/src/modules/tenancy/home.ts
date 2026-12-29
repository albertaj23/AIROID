/** Making networks (contract 2.2.0): used by the network routes, setup, bootstrap and the CLI. */
import type { Network } from '@nexus/contracts';
import type { Clock } from '../../core/clock.js';
import type { IdGen } from '../../core/ids.js';
import { HOME_NETWORK_ID, HOME_NETWORK_NAME, type Repositories } from '../../core/repositories.js';

export interface TenancyDeps {
  repos: Repositories;
  ids: IdGen;
  clock: Clock;
}

/** The id migration 0006 gives Home's "Everyone". */
const HOME_EVERYONE_ID = 'ugr_00000000000000000000000001';

export const EVERYONE = {
  name: 'Everyone',
  description: 'Every member of this network, with every device group until narrowed',
};

/**
 * A new network with `adminId` as its admin and an "Everyone" user group that takes every new member
 * and is granted every new device group (owner decision D4).
 */
export function createNetwork(
  { repos, ids, clock }: TenancyDeps,
  input: { name: string; adminId: string; id?: string },
): Network {
  return repos.transaction(() => {
    const at = clock.nowIso();
    const network = repos.networks.create({
      id: input.id ?? ids.next('network'),
      name: input.name,
      at,
    });
    repos.userGroups.create({
      id: ids.next('userGroup'),
      ...EVERYONE,
      userIds: [],
      deviceGroupIds: [],
      networkId: network.id,
      autoAddMembers: true,
      autoGrantGroups: true,
      at,
    });
    repos.networks.putMember({
      networkId: network.id,
      userId: input.adminId,
      role: 'admin',
      status: 'active',
      at,
    });
    return network;
  });
}

/**
 * On a new hub Home shares by default, like every network made later (D4). The migration makes its
 * "Everyone" group before there is any account, with the automatic flags off, so it is made again
 * here. Only for the very first account: a hub that already has accounts keeps its access rules.
 */
function shareNewHome({ repos, clock }: TenancyDeps): void {
  const old = repos.userGroups
    .list()
    .find((g) => g.networkId === HOME_NETWORK_ID && g.name === EVERYONE.name);
  if (old) repos.userGroups.delete(old.id);
  repos.userGroups.create({
    id: old?.id ?? HOME_EVERYONE_ID,
    ...EVERYONE,
    userIds: [],
    deviceGroupIds: repos.groups
      .list()
      .filter((g) => g.networkId === HOME_NETWORK_ID)
      .map((g) => g.id),
    networkId: HOME_NETWORK_ID,
    autoAddMembers: true,
    autoGrantGroups: true,
    at: clock.nowIso(),
  });
}

/**
 * Makes an account an admin of Home (first account, CLI), making Home again if it was deleted.
 * Call it after the account is stored, in the same transaction.
 */
export function joinHome(deps: TenancyDeps, userId: string): void {
  const { repos, clock } = deps;
  repos.transaction(() => {
    if (!repos.networks.get(HOME_NETWORK_ID))
      createNetwork(deps, { id: HOME_NETWORK_ID, name: HOME_NETWORK_NAME, adminId: userId });
    else {
      if (repos.users.count() === 1) shareNewHome(deps);
      repos.networks.putMember({
        networkId: HOME_NETWORK_ID,
        userId,
        role: 'admin',
        status: 'active',
        at: clock.nowIso(),
      });
    }
  });
}
