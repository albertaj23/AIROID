/** SQLite networks and memberships (migration 0008). */
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Network } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { NetworkMemberRecord, NetworkRepository } from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import {
  deviceGroups,
  devices,
  networkMembers,
  networks,
  userGroupMembers,
  userGroups,
  users,
} from '../schema.js';
import type { Tx } from './devices.js';
import { byIdAsc } from './shared.js';

type Row = typeof networks.$inferSelect;

const view = (r: Row): Network => ({
  id: r.id,
  name: r.name,
  approveJoins: r.approveJoins,
  activityAccess: r.activityAccess,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

export function createNetworkRepository(db: NexusDb, tx: Tx): NetworkRepository {
  const row = (id: string) => db.select().from(networks).where(eq(networks.id, id)).get();
  const memberOf = (networkId: string, userId: string) =>
    and(eq(networkMembers.networkId, networkId), eq(networkMembers.userId, userId));
  const member = (networkId: string, userId: string): NetworkMemberRecord | undefined =>
    db.select().from(networkMembers).where(memberOf(networkId, userId)).get();

  return {
    create: (input) =>
      tx(() => {
        if (row(input.id)) throw new NexusError('CONFLICT', `Network ${input.id} exists`);
        db.insert(networks)
          .values({
            id: input.id,
            name: input.name,
            approveJoins: input.approveJoins ?? false,
            createdAt: input.at,
            updatedAt: input.at,
          })
          .run();
        return view(row(input.id)!);
      }),
    get: (id) => {
      const r = row(id);
      return r ? view(r) : undefined;
    },
    list: () =>
      db
        .select()
        .from(networks)
        .all()
        .sort((a, b) => byIdAsc(a.name, b.name) || byIdAsc(a.id, b.id))
        .map(view),
    update: (id, patch, at) =>
      tx(() => {
        if (!row(id)) return undefined;
        db.update(networks)
          .set({
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.approveJoins !== undefined ? { approveJoins: patch.approveJoins } : {}),
            ...(patch.activityAccess !== undefined ? { activityAccess: patch.activityAccess } : {}),
            updatedAt: at,
          })
          .where(eq(networks.id, id))
          .run();
        return view(row(id)!);
      }),
    delete: (id) =>
      tx(() => {
        if (!row(id)) return false;
        if (db.select({ id: devices.id }).from(devices).where(eq(devices.networkId, id)).get())
          throw new NexusError('CONFLICT', 'This network still has devices', { networkId: id });
        // Their members and grants cascade; the network's memberships and history do too.
        db.delete(userGroups).where(eq(userGroups.networkId, id)).run();
        db.delete(deviceGroups).where(eq(deviceGroups.networkId, id)).run();
        db.delete(networks).where(eq(networks.id, id)).run();
        return true;
      }),
    member,
    members: (networkId) =>
      db
        .select()
        .from(networkMembers)
        .where(eq(networkMembers.networkId, networkId))
        .orderBy(asc(networkMembers.joinedAt), asc(networkMembers.userId))
        .all(),
    membershipsOf: (userId) =>
      db
        .select()
        .from(networkMembers)
        .where(eq(networkMembers.userId, userId))
        .orderBy(asc(networkMembers.networkId))
        .all(),
    putMember: (input) =>
      tx(() => {
        if (!row(input.networkId))
          throw new NexusError('NOT_FOUND', `Network ${input.networkId} not found`, {
            networkId: input.networkId,
          });
        if (!db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).get())
          throw new NexusError('NOT_FOUND', `User ${input.userId} not found`, {
            userId: input.userId,
          });
        const prev = member(input.networkId, input.userId);
        if (prev)
          db.update(networkMembers)
            .set({
              role: input.role,
              status: input.status,
              ...(input.canSeeActivity !== undefined
                ? { canSeeActivity: input.canSeeActivity }
                : {}),
            })
            .where(memberOf(input.networkId, input.userId))
            .run();
        else
          db.insert(networkMembers)
            .values({
              networkId: input.networkId,
              userId: input.userId,
              role: input.role,
              status: input.status,
              joinedAt: input.at,
              canSeeActivity: input.canSeeActivity ?? false,
            })
            .run();
        // Joined or asked to: from now on the account is never cleaned up as unused.
        db.update(users).set({ unusedExpiresAt: null }).where(eq(users.id, input.userId)).run();
        if (input.status === 'active' && prev?.status !== 'active') {
          const taking = db
            .select({ id: userGroups.id })
            .from(userGroups)
            .where(
              and(eq(userGroups.networkId, input.networkId), eq(userGroups.autoAddMembers, true)),
            )
            .all();
          for (const g of taking)
            db.insert(userGroupMembers)
              .values({ userGroupId: g.id, userId: input.userId })
              .onConflictDoNothing()
              .run();
        }
        return member(input.networkId, input.userId)!;
      }),
    removeMember: (networkId, userId) =>
      tx(() => {
        const gone = db.delete(networkMembers).where(memberOf(networkId, userId)).run().changes > 0;
        if (gone)
          db.delete(userGroupMembers)
            .where(
              and(
                eq(userGroupMembers.userId, userId),
                inArray(
                  userGroupMembers.userGroupId,
                  db
                    .select({ id: userGroups.id })
                    .from(userGroups)
                    .where(eq(userGroups.networkId, networkId)),
                ),
              ),
            )
            .run();
        return gone;
      }),
  };
}
