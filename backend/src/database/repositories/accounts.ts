/** SQLite user, session and account-link repositories (BE-001, ADR-0003, ADR-0014). */
import {
  and,
  asc,
  count,
  desc,
  eq,
  isNotNull,
  isNull,
  lt,
  notExists,
  notInArray,
  or,
} from 'drizzle-orm';
import type { AccountEvent } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type {
  AccountEventRepository,
  AccountTokenRecord,
  AccountTokenRepository,
  GoogleIdentityRepository,
  SessionRecord,
  SessionRepository,
  UserRecord,
  UserRepository,
} from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import {
  accountEvents,
  accountTokens,
  googleIdentities,
  networkMembers,
  sessions,
  users,
} from '../schema.js';
import { compact } from './shared.js';

type UserRow = typeof users.$inferSelect;
type SessionRow = typeof sessions.$inferSelect;

const toUser = (r: UserRow): UserRecord =>
  compact({
    id: r.id,
    username: r.username,
    role: r.role,
    status: r.status,
    email: r.email ?? undefined,
    pendingEmail: r.pendingEmail ?? undefined,
    passwordHash: r.passwordHash,
    createdAt: r.createdAt,
  });
const toSession = (r: SessionRow): SessionRecord =>
  compact({
    id: r.id,
    userId: r.userId,
    tokenHash: r.tokenHash,
    clientType: r.clientType,
    createdAt: r.createdAt,
    lastSeenAt: r.lastSeenAt,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt ?? undefined,
  });

export function createUserRepository(db: NexusDb): UserRepository {
  const one = (r: UserRow | undefined) => (r ? toUser(r) : undefined);
  const byId = (id: string) => one(db.select().from(users).where(eq(users.id, id)).get());
  const byEmail = (email: string) =>
    one(db.select().from(users).where(eq(users.email, email)).get());
  const claimEmail = (email: string, except?: string) => {
    const other = byEmail(email);
    if (other && other.id !== except)
      throw new NexusError('CONFLICT', 'Another account uses this email');
  };
  /** Signed up, never used and out of time (BE-016). */
  const unused = (now: string) =>
    and(
      lt(users.unusedExpiresAt, now),
      eq(users.role, 'member'),
      eq(users.status, 'active'),
      notExists(db.select().from(networkMembers).where(eq(networkMembers.userId, users.id))),
    );
  return {
    listUnused: (now) =>
      db
        .select()
        .from(users)
        .where(unused(now))
        .orderBy(asc(users.createdAt), asc(users.id))
        .all()
        .map(toUser),
    deleteUnused: (id, now) =>
      db
        .delete(users)
        .where(and(eq(users.id, id), unused(now)))
        .run().changes > 0,
    create: (input) => {
      if (db.select({ id: users.id }).from(users).where(eq(users.username, input.username)).get())
        throw new NexusError('CONFLICT', `Username "${input.username}" is taken`);
      if (input.email !== undefined) claimEmail(input.email);
      db.insert(users)
        .values({
          id: input.id,
          username: input.username,
          passwordHash: input.passwordHash,
          role: input.role ?? 'admin',
          status: input.status ?? 'active',
          email: input.email ?? null,
          createdAt: input.at,
          unusedExpiresAt: input.unusedExpiresAt ?? null,
        })
        .run();
      return one(db.select().from(users).where(eq(users.id, input.id)).get())!;
    },
    get: (id) => one(db.select().from(users).where(eq(users.id, id)).get()),
    findByUsername: (username) =>
      one(db.select().from(users).where(eq(users.username, username)).get()),
    list: () =>
      db.select().from(users).orderBy(asc(users.createdAt), asc(users.id)).all().map(toUser),
    setPasswordHash: (id, passwordHash) =>
      db.update(users).set({ passwordHash }).where(eq(users.id, id)).run().changes > 0,
    findByEmail: byEmail,
    extendUnused: (id, unusedExpiresAt) => {
      db.update(users)
        .set({ unusedExpiresAt })
        .where(and(eq(users.id, id), isNotNull(users.unusedExpiresAt)))
        .run();
    },
    setStatus: (id, status) => {
      db.update(users).set({ status }).where(eq(users.id, id)).run();
      return byId(id);
    },
    setEmail: (id, email) => {
      claimEmail(email, id);
      db.update(users).set({ email }).where(eq(users.id, id)).run();
      return byId(id);
    },
    setPendingEmail: (id, email) => {
      db.update(users)
        .set({ pendingEmail: email ?? null })
        .where(eq(users.id, id))
        .run();
      return byId(id);
    },
    setRole: (id, role) => {
      db.update(users)
        .set({ role, ...(role === 'admin' ? { unusedExpiresAt: null } : {}) })
        .where(eq(users.id, id))
        .run();
      return one(db.select().from(users).where(eq(users.id, id)).get());
    },
    // sessions.user_id cascades on delete
    delete: (id) => db.delete(users).where(eq(users.id, id)).run().changes > 0,
    count: () => db.select({ n: count() }).from(users).get()?.n ?? 0,
    countAdmins: () =>
      db
        .select({ n: count() })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
        .get()?.n ?? 0,
  };
}

export function createSessionRepository(db: NexusDb): SessionRepository {
  return {
    create: (s) => {
      db.insert(sessions)
        .values({ ...s, revokedAt: s.revokedAt ?? null })
        .run();
    },
    findByTokenHash: (tokenHash) => {
      const r = db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get();
      return r ? toSession(r) : undefined;
    },
    touch: (id, lastSeenAt, expiresAt) => {
      db.update(sessions).set({ lastSeenAt, expiresAt }).where(eq(sessions.id, id)).run();
    },
    revoke: (id, at) => {
      const r = db.select().from(sessions).where(eq(sessions.id, id)).get();
      if (!r || r.revokedAt) return false;
      db.update(sessions).set({ revokedAt: at }).where(eq(sessions.id, id)).run();
      return true;
    },
    revokeAllForUser: (userId, at) =>
      db
        .update(sessions)
        .set({ revokedAt: at })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
        .run().changes,
    deleteExpired: (now) =>
      db
        .delete(sessions)
        .where(or(isNotNull(sessions.revokedAt), lt(sessions.expiresAt, now)))
        .run().changes,
    get: (id) => {
      const r = db.select().from(sessions).where(eq(sessions.id, id)).get();
      return r ? toSession(r) : undefined;
    },
    listForUser: (userId) =>
      db
        .select()
        .from(sessions)
        .where(eq(sessions.userId, userId))
        .orderBy(asc(sessions.createdAt), asc(sessions.id))
        .all()
        .map(toSession),
  };
}

const toToken = (r: typeof accountTokens.$inferSelect): AccountTokenRecord =>
  compact({ ...r, usedAt: r.usedAt ?? undefined, email: r.email ?? undefined });

export function createAccountTokenRepository(db: NexusDb): AccountTokenRepository {
  const one = (r: typeof accountTokens.$inferSelect | undefined) => (r ? toToken(r) : undefined);
  const owned = (userId: string, kind?: AccountTokenRecord['kind']) =>
    and(eq(accountTokens.userId, userId), kind ? eq(accountTokens.kind, kind) : undefined);
  return {
    replace: (t) => {
      db.delete(accountTokens).where(owned(t.userId, t.kind)).run();
      db.insert(accountTokens)
        .values({ ...t, usedAt: t.usedAt ?? null, email: t.email ?? null })
        .run();
    },
    find: (hash) =>
      one(db.select().from(accountTokens).where(eq(accountTokens.tokenHash, hash)).get()),
    findForUser: (userId, kind) =>
      one(db.select().from(accountTokens).where(owned(userId, kind)).get()),
    markUsed: (hash, at) =>
      db
        .update(accountTokens)
        .set({ usedAt: at })
        .where(and(eq(accountTokens.tokenHash, hash), isNull(accountTokens.usedAt)))
        .run().changes > 0,
    setDelivery: (hash, delivery) => {
      db.update(accountTokens).set({ delivery }).where(eq(accountTokens.tokenHash, hash)).run();
    },
    deleteForUser: (userId, kind) => {
      db.delete(accountTokens).where(owned(userId, kind)).run();
    },
  };
}

export function createGoogleIdentityRepository(db: NexusDb): GoogleIdentityRepository {
  const bySub = (sub: string) =>
    db.select().from(googleIdentities).where(eq(googleIdentities.sub, sub)).get();
  const byUser = (userId: string) =>
    db.select().from(googleIdentities).where(eq(googleIdentities.userId, userId)).get();
  return {
    findBySub: bySub,
    findByUser: byUser,
    link: (identity, opts) => {
      if (bySub(identity.sub) || byUser(identity.userId))
        throw new NexusError('CONFLICT', 'This Google account or this user is already linked');
      db.insert(googleIdentities).values(identity).run();
      if (!opts?.keepUnused)
        db.update(users).set({ unusedExpiresAt: null }).where(eq(users.id, identity.userId)).run();
    },
    unlink: (userId) =>
      db.delete(googleIdentities).where(eq(googleIdentities.userId, userId)).run().changes > 0,
  };
}

export function createAccountEventRepository(db: NexusDb): AccountEventRepository {
  const toEvent = (r: typeof accountEvents.$inferSelect): AccountEvent =>
    compact({
      ...r,
      type: r.type as AccountEvent['type'],
      actorId: r.actorId ?? undefined,
    });
  return {
    append: (e) => {
      db.insert(accountEvents)
        .values({ ...e, actorId: e.actorId ?? null })
        .run();
    },
    list: ({ limit, before }) => {
      const rows = db
        .select()
        .from(accountEvents)
        .where(before ? lt(accountEvents.id, before) : undefined)
        .orderBy(desc(accountEvents.id))
        .limit(limit + 1)
        .all();
      const items = rows.slice(0, limit).map(toEvent);
      return rows.length > limit ? { items, nextCursor: items.at(-1)!.id } : { items };
    },
    prune: (before, keepNewest) => {
      const keep = db
        .select({ id: accountEvents.id })
        .from(accountEvents)
        .orderBy(desc(accountEvents.id))
        .limit(keepNewest);
      return db
        .delete(accountEvents)
        .where(or(lt(accountEvents.timestamp, before), notInArray(accountEvents.id, keep)))
        .run().changes;
    },
  };
}
