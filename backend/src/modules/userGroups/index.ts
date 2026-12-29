/**
 * User groups (ADR-0015), per network and for its admins only:
 *   listUserGroups, createUserGroup, updateUserGroup, deleteUserGroup,
 *   setUserGroupMembers, setUserGroupGrants
 * Changes to members or grants publish `access.updated` for the accounts concerned.
 */
import type { FastifyRequest } from 'fastify';
import type {
  CreateUserGroupRequest,
  SetUserGroupGrantsRequest,
  SetUserGroupMembersRequest,
  UpdateUserGroupRequest,
  UserGroup,
  UserGroupList,
} from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';

export function createUserGroupsModule(deps: ModuleDeps): NexusModule {
  const { repos, bus, clock, ids, log } = deps;

  const access = createAccess(repos);
  const notFound = (id: string) =>
    new NexusError('NOT_FOUND', `User group ${id} not found`, { userGroupId: id });
  const idParam = (req: FastifyRequest) => (req.params as { id: string }).id;
  const existing = (id: string): UserGroup => {
    const g = repos.userGroups.get(id);
    if (!g) throw notFound(id);
    return g;
  };
  /**
   * Unknown ids in a body are a validation error (400), not a 404. Accounts and device groups
   * outside the user group's network are unknown.
   */
  const requireKnown = (
    networkId: string,
    userIds: readonly string[],
    groupIds: readonly string[],
  ) => {
    const users = [...new Set(userIds)].filter((u) => !repos.networks.member(networkId, u));
    if (users.length)
      throw new NexusError('VALIDATION_FAILED', `Unknown user ids: ${users.length}`, {
        userIds: users,
      });
    const groups = [...new Set(groupIds)].filter(
      (g) => repos.groups.get(g)?.networkId !== networkId,
    );
    if (groups.length)
      throw new NexusError('VALIDATION_FAILED', `Unknown group ids: ${groups.length}`, {
        groupIds: groups,
      });
  };
  const changed = (userIds: readonly string[], req: FastifyRequest, userGroupId: string) => {
    log.info({ userGroupId, actorId: req.auth?.user.id }, 'user group access changed');
    if (userIds.length > 0)
      bus.publish({ type: 'access.updated', userIds: [...new Set(userIds)], at: clock.nowIso() });
  };

  return {
    name: 'userGroups',
    routes: (scope) => {
      route(
        scope,
        'listUserGroups',
        async (req): Promise<UserGroupList> => {
          const managed = access.managedNetworkIds(sessionOf(req));
          return { items: repos.userGroups.list().filter((g) => managed.has(g.networkId!)) };
        },
        { access },
      );

      route(
        scope,
        'createUserGroup',
        async (req, reply) => {
          const body = req.body as CreateUserGroupRequest;
          const networkId = access.targetNetwork(sessionOf(req), body.networkId);
          const group = repos.transaction(() => {
            requireKnown(networkId, body.userIds ?? [], body.deviceGroupIds ?? []);
            return repos.userGroups.create({
              id: ids.next('userGroup'),
              name: body.name,
              ...(body.description !== undefined ? { description: body.description } : {}),
              userIds: body.userIds ?? [],
              deviceGroupIds: body.deviceGroupIds ?? [],
              at: clock.nowIso(),
              networkId,
            });
          });
          changed(group.userIds, req, group.id);
          reply.code(201);
          return group;
        },
        { access },
      );

      route(
        scope,
        'updateUserGroup',
        async (req) => {
          const id = idParam(req);
          const body = req.body as UpdateUserGroupRequest;
          access.requireManageUserGroup(sessionOf(req), id);
          const group = repos.userGroups.update(
            id,
            {
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.description !== undefined ? { description: body.description } : {}),
            },
            clock.nowIso(),
          );
          if (!group) throw notFound(id);
          return group;
        },
        { access },
      );

      route(
        scope,
        'deleteUserGroup',
        async (req, reply) => {
          const id = idParam(req);
          access.requireManageUserGroup(sessionOf(req), id);
          const group = existing(id);
          repos.userGroups.delete(id);
          changed(group.userIds, req, id);
          return reply.code(204).send();
        },
        { access },
      );

      route(
        scope,
        'setUserGroupMembers',
        async (req) => {
          const id = idParam(req);
          const { userIds } = req.body as SetUserGroupMembersRequest;
          access.requireManageUserGroup(sessionOf(req), id);
          const { before, group } = repos.transaction(() => {
            const prev = existing(id);
            requireKnown(prev.networkId!, userIds, []);
            return {
              before: prev,
              group: repos.userGroups.setMembers(id, userIds, clock.nowIso())!,
            };
          });
          changed([...before.userIds, ...group.userIds], req, id);
          return group;
        },
        { access },
      );

      route(
        scope,
        'setUserGroupGrants',
        async (req) => {
          const id = idParam(req);
          const { deviceGroupIds } = req.body as SetUserGroupGrantsRequest;
          access.requireManageUserGroup(sessionOf(req), id);
          const group = repos.transaction(() => {
            requireKnown(existing(id).networkId!, [], deviceGroupIds);
            return repos.userGroups.setGrants(id, deviceGroupIds, clock.nowIso())!;
          });
          changed(group.userIds, req, id);
          return group;
        },
        { access },
      );
    },
  };
}
