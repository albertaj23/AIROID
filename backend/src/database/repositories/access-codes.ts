/** SQLite access codes (2.3.0; table from migration 0008). Only the MAC of a code is stored. */
import { and, desc, eq, gt, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { NexusError } from '../../core/errors.js';
import type { AccessCodeRecord, AccessCodeRepository } from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import { accessCodes, networks } from '../schema.js';
import { compact } from './shared.js';

const toRecord = (r: typeof accessCodes.$inferSelect): AccessCodeRecord =>
  compact({
    id: r.id,
    kind: r.kind,
    networkId: r.networkId ?? undefined,
    codeMac: r.codeMac,
    createdBy: r.createdBy ?? undefined,
    createdAt: r.createdAt,
    // The columns are nullable; a row without them is unusable.
    expiresAt: r.expiresAt ?? r.createdAt,
    maxUses: r.maxUses ?? 0,
    uses: r.uses,
    revokedAt: r.revokedAt ?? undefined,
  });

/** Not revoked, not expired, with a use left (NULLs compare as unusable). */
const usable = (now: string) =>
  and(
    isNull(accessCodes.revokedAt),
    gt(accessCodes.expiresAt, now),
    lt(accessCodes.uses, accessCodes.maxUses),
  );

export function createAccessCodeRepository(db: NexusDb): AccessCodeRepository {
  const one = (r: typeof accessCodes.$inferSelect | undefined) => (r ? toRecord(r) : undefined);
  return {
    create: (c) => {
      if (
        c.networkId !== undefined &&
        !db.select({ id: networks.id }).from(networks).where(eq(networks.id, c.networkId)).get()
      )
        throw new NexusError('NOT_FOUND', `Network ${c.networkId} not found`, {
          networkId: c.networkId,
        });
      db.insert(accessCodes)
        .values({
          ...c,
          networkId: c.networkId ?? null,
          createdBy: c.createdBy ?? null,
          revokedAt: c.revokedAt ?? null,
        })
        .run();
    },
    get: (id) => one(db.select().from(accessCodes).where(eq(accessCodes.id, id)).get()),
    findByMac: (mac) =>
      one(db.select().from(accessCodes).where(eq(accessCodes.codeMac, mac)).get()),
    listUsable: (kind, now, networkId) =>
      db
        .select()
        .from(accessCodes)
        .where(
          and(
            eq(accessCodes.kind, kind),
            networkId !== undefined ? eq(accessCodes.networkId, networkId) : undefined,
            usable(now),
          ),
        )
        .orderBy(desc(accessCodes.id))
        .all()
        .map(toRecord),
    use: (id, now) =>
      db
        .update(accessCodes)
        .set({ uses: sql`${accessCodes.uses} + 1` })
        .where(and(eq(accessCodes.id, id), usable(now)))
        .run().changes > 0,
    revoke: (id, at) =>
      db
        .update(accessCodes)
        .set({ revokedAt: at })
        .where(and(eq(accessCodes.id, id), isNull(accessCodes.revokedAt)))
        .run().changes > 0,
    revokeForNetwork: (networkId, at) =>
      db
        .update(accessCodes)
        .set({ revokedAt: at })
        .where(and(eq(accessCodes.networkId, networkId), isNull(accessCodes.revokedAt)))
        .run().changes,
    purge: (now) =>
      db
        .delete(accessCodes)
        .where(
          or(
            isNotNull(accessCodes.revokedAt),
            isNull(accessCodes.expiresAt),
            lte(accessCodes.expiresAt, now),
            sql`${accessCodes.uses} >= ${accessCodes.maxUses}`,
          ),
        )
        .run().changes,
  };
}
