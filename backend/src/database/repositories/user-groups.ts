/** SQLite user groups and their device-group grants (ADR-0015). */
import { and, asc, eq, ne } from 'drizzle-orm';
import type { UserGroup } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import { HOME_NETWORK_ID, type UserGroupRepository } from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import {
  deviceGroups,
  networks,
  userGroupGrants,
  userGroupMembers,
  userGroups,
  users,
} from '../schema.js';
import type { Tx } from './devices.js';
import { byIdAsc, compact } from './shared.js';

type Row = typeof userGroups.$inferSelect;

export function createUserGroupRepository(db: NexusDb, tx: Tx): UserGroupRepository {
  const row = (id: string) => db.select().from(userGroups).where(eq(userGroups.id, id)).get();
  const view = (r: Row): UserGroup =>
    compact({
      id: r.id,
      name: r.name,
      description: r.description ?? undefined,
      userIds: db
        .select({ id: userGroupMembers.userId })
        .from(userGroupMembers)
        .where(eq(userGroupMembers.userGroupId, r.id))
        .all()
        .map((x) => x.id)
        .sort(byIdAsc),
      deviceGroupIds: db
        .select({ id: userGroupGrants.groupId })
        .from(userGroupGrants)
        .where(eq(userGroupGrants.userGroupId, r.id))
        .all()
        .map((x) => x.id)
        .sort(byIdAsc),
      networkId: r.networkId ?? undefined,
    });
  const checkName = (networkId: string | null, name: string, except?: string) => {
    const hit = db
      .select({ id: userGroups.id })
      .from(userGroups)
      .where(
        and(
          eq(userGroups.networkId, networkId!),
          eq(userGroups.name, name),
          except ? ne(userGroups.id, except) : undefined,
        ),
      )
      .get();
    if (hit) throw new NexusError('CONFLICT', `User group name "${name}" is taken`);
  };
  const replaceMembers = (userGroupId: string, ids: string[]) => {
    const unique = [...new Set(ids)];
    for (const userId of unique)
      if (!db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get())
        throw new NexusError('NOT_FOUND', `User ${userId} not found`, { userId });
    db.delete(userGroupMembers).where(eq(userGroupMembers.userGroupId, userGroupId)).run();
    for (const userId of unique) db.insert(userGroupMembers).values({ userGroupId, userId }).run();
  };
  const replaceGrants = (userGroupId: string, ids: string[]) => {
    const networkId = row(userGroupId)!.networkId!;
    const unique = [...new Set(ids)];
    for (const groupId of unique)
      if (
        !db
          .select({ id: deviceGroups.id })
          .from(deviceGroups)
          .where(and(eq(deviceGroups.id, groupId), eq(deviceGroups.networkId, networkId)))
          .get()
      )
        throw new NexusError('NOT_FOUND', `Group ${groupId} not found`, { groupId });
    db.delete(userGroupGrants).where(eq(userGroupGrants.userGroupId, userGroupId)).run();
    for (const groupId of unique) db.insert(userGroupGrants).values({ userGroupId, groupId }).run();
  };
  /** Runs `change` on an existing group, bumps updatedAt and returns the new view. */
  const modify = (id: string, at: string, change: () => void) =>
    tx(() => {
      if (!row(id)) return undefined;
      change();
      db.update(userGroups).set({ updatedAt: at }).where(eq(userGroups.id, id)).run();
      return view(row(id)!);
    });

  return {
    create: (input) =>
      tx(() => {
        const networkId = input.networkId ?? HOME_NETWORK_ID;
        if (!db.select({ id: networks.id }).from(networks).where(eq(networks.id, networkId)).get())
          throw new NexusError('NOT_FOUND', `Network ${networkId} not found`, { networkId });
        checkName(networkId, input.name);
        db.insert(userGroups)
          .values({
            id: input.id,
            networkId,
            autoAddMembers: input.autoAddMembers ?? false,
            autoGrantGroups: input.autoGrantGroups ?? false,
            name: input.name,
            description: input.description ?? null,
            createdAt: input.at,
            updatedAt: input.at,
          })
          .run();
        replaceMembers(input.id, input.userIds);
        replaceGrants(input.id, input.deviceGroupIds);
        return view(row(input.id)!);
      }),
    get: (id) => {
      const r = row(id);
      return r ? view(r) : undefined;
    },
    list: () =>
      db
        .select()
        .from(userGroups)
        .all()
        .sort((a, b) => byIdAsc(a.name, b.name))
        .map(view),
    update: (id, patch, at) =>
      modify(id, at, () => {
        if (patch.name !== undefined) checkName(row(id)!.networkId, patch.name, id);
        db.update(userGroups)
          .set({
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            updatedAt: at,
          })
          .where(eq(userGroups.id, id))
          .run();
      }),
    setMembers: (id, userIds, at) =>
      modify(id, at, () => {
        // Taking someone out narrows the group: it stops taking new members by itself.
        if (view(row(id)!).userIds.some((u) => !userIds.includes(u)))
          db.update(userGroups).set({ autoAddMembers: false }).where(eq(userGroups.id, id)).run();
        replaceMembers(id, userIds);
      }),
    setGrants: (id, groupIds, at) =>
      modify(id, at, () => {
        if (view(row(id)!).deviceGroupIds.some((g) => !groupIds.includes(g)))
          db.update(userGroups).set({ autoGrantGroups: false }).where(eq(userGroups.id, id)).run();
        replaceGrants(id, groupIds);
      }),
    delete: (id) => db.delete(userGroups).where(eq(userGroups.id, id)).run().changes > 0,
    grantedGroupIds: (userId) =>
      db
        .selectDistinct({ id: userGroupGrants.groupId })
        .from(userGroupGrants)
        .innerJoin(userGroupMembers, eq(userGroupMembers.userGroupId, userGroupGrants.userGroupId))
        .where(eq(userGroupMembers.userId, userId))
        .orderBy(asc(userGroupGrants.groupId))
        .all()
        .map((x) => x.id),
  };
}
