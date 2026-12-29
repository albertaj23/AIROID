/** SQLite command and event history repositories (BE-001). Newest-first, paged by id cursor. */
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { CommandRecord, EventRecord, EventType } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { CommandRepository, EventRepository } from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import { commands, deviceEvents, devices, users } from '../schema.js';
import { compact, toPage } from './shared.js';

type CommandRow = typeof commands.$inferSelect;
type EventRow = typeof deviceEvents.$inferSelect;

/** The account behind an actor id, while it exists. */
const actorOf = (db: NexusDb, id: string | null) =>
  id === null
    ? undefined
    : db
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(eq(users.id, id))
        .get();

const toCommand = (db: NexusDb, r: CommandRow): CommandRecord =>
  compact({
    id: r.id,
    deviceId: r.deviceId,
    actor: actorOf(db, r.actorId),
    request: r.payload,
    idempotencyKey: r.idempotencyKey ?? undefined,
    status: r.executionStatus,
    error: r.error ?? undefined,
    resultVersion: r.resultVersion ?? undefined,
    createdAt: r.createdAt,
    completedAt: r.completedAt ?? undefined,
  });

const toEvent = (db: NexusDb, r: EventRow): EventRecord =>
  compact({
    id: r.id,
    type: r.eventType as EventType,
    deviceId: r.deviceId ?? undefined,
    actor: actorOf(db, r.actorId),
    payload: r.payload,
    timestamp: r.timestamp,
  });

const deviceNetwork = (db: NexusDb, deviceId: string): string | undefined =>
  db.select({ networkId: devices.networkId }).from(devices).where(eq(devices.id, deviceId)).get()
    ?.networkId ?? undefined;

const newestCommandNetwork = (db: NexusDb, deviceId: string): string | undefined =>
  db
    .select({ networkId: commands.networkId })
    .from(commands)
    .where(and(eq(commands.deviceId, deviceId), isNotNull(commands.networkId)))
    .orderBy(desc(commands.id))
    .limit(1)
    .get()?.networkId ?? undefined;

const newestEventNetwork = (db: NexusDb, deviceId: string): string | undefined =>
  db
    .select({ networkId: deviceEvents.networkId })
    .from(deviceEvents)
    .where(and(eq(deviceEvents.deviceId, deviceId), isNotNull(deviceEvents.networkId)))
    .orderBy(desc(deviceEvents.id))
    .limit(1)
    .get()?.networkId ?? undefined;

export function createCommandRepository(db: NexusDb): CommandRepository {
  const row = (id: string) => db.select().from(commands).where(eq(commands.id, id)).get();
  const view = (r: CommandRow) => toCommand(db, r);
  return {
    create: (c) => {
      if (row(c.id)) throw new NexusError('CONFLICT', `Command ${c.id} exists`);
      db.insert(commands)
        .values({
          id: c.id,
          deviceId: c.deviceId,
          commandType: c.request.type,
          payload: c.request,
          executionStatus: c.status,
          error: c.error ?? null,
          resultVersion: c.resultVersion ?? null,
          createdAt: c.createdAt,
          completedAt: c.completedAt ?? null,
          idempotencyKey: c.idempotencyKey ?? null,
          networkId: deviceNetwork(db, c.deviceId) ?? null,
          actorId: c.actor?.id ?? null,
        })
        .run();
    },
    networkOf: (id) => row(id)?.networkId ?? undefined,
    networkOfDevice: (deviceId) => newestCommandNetwork(db, deviceId),
    complete: (id, c) => {
      // Only a pending command changes; a completed one is returned as it is.
      db.update(commands)
        .set({
          executionStatus: c.status,
          completedAt: c.completedAt,
          ...(c.error ? { error: c.error } : {}),
          ...(c.resultVersion !== undefined ? { resultVersion: c.resultVersion } : {}),
        })
        .where(and(eq(commands.id, id), eq(commands.executionStatus, 'pending')))
        .run();
      const r = row(id);
      return r ? view(r) : undefined;
    },
    get: (id) => {
      const r = row(id);
      return r ? view(r) : undefined;
    },
    findByIdempotencyKey: (deviceId, key) => {
      const r = db
        .select()
        .from(commands)
        .where(and(eq(commands.deviceId, deviceId), eq(commands.idempotencyKey, key)))
        .get();
      return r ? view(r) : undefined;
    },
    listByDevice: (deviceId, req) => {
      const rows = db
        .select()
        .from(commands)
        .where(
          and(
            eq(commands.deviceId, deviceId),
            req.before ? lt(commands.id, req.before) : undefined,
          ),
        )
        .orderBy(desc(commands.id))
        .limit(req.limit + 1)
        .all();
      return toPage(rows.map(view), req);
    },
    failPending: (error, at) =>
      db
        .update(commands)
        .set({ executionStatus: 'failed', error, completedAt: at })
        .where(eq(commands.executionStatus, 'pending'))
        .returning()
        .all()
        .map(view)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    pruneFinished: (before, limit) =>
      db.run(sql`
        DELETE FROM ${commands} WHERE ${commands.id} IN (
          SELECT ${commands.id} FROM ${commands}
          WHERE ${commands.executionStatus} != 'pending'
            AND COALESCE(${commands.completedAt}, ${commands.createdAt}) < ${before}
          ORDER BY ${commands.id} LIMIT ${limit})`).changes,
  };
}

export function createEventRepository(db: NexusDb): EventRepository {
  return {
    append: (e, networkId) => {
      const network =
        networkId ??
        (e.deviceId === undefined
          ? undefined
          : (deviceNetwork(db, e.deviceId) ??
            newestCommandNetwork(db, e.deviceId) ??
            newestEventNetwork(db, e.deviceId)));
      db.insert(deviceEvents)
        .values({
          id: e.id,
          deviceId: e.deviceId ?? null,
          eventType: e.type,
          payload: e.payload,
          timestamp: e.timestamp,
          networkId: network ?? null,
          actorId: e.actor?.id ?? null,
        })
        .run();
    },
    list: (q) => {
      const v = q.visible;
      // `or` of nothing matches nothing, never everything.
      const seen = v
        ? (or(
            v.networkIds.length ? inArray(deviceEvents.networkId, v.networkIds) : undefined,
            v.deviceIds.length ? inArray(deviceEvents.deviceId, v.deviceIds) : undefined,
            v.hub ? isNull(deviceEvents.networkId) : undefined,
          ) ?? sql`0`)
        : undefined;
      const rows = db
        .select()
        .from(deviceEvents)
        .where(
          and(
            q.deviceId ? eq(deviceEvents.deviceId, q.deviceId) : undefined,
            q.deviceIds
              ? q.deviceIds.length > 0
                ? inArray(deviceEvents.deviceId, q.deviceIds)
                : sql`0`
              : undefined,
            q.type ? eq(deviceEvents.eventType, q.type) : undefined,
            q.networkId ? eq(deviceEvents.networkId, q.networkId) : undefined,
            seen,
            q.before ? lt(deviceEvents.id, q.before) : undefined,
          ),
        )
        .orderBy(desc(deviceEvents.id))
        .limit(q.limit + 1)
        .all();
      return toPage(
        rows.map((r) => toEvent(db, r)),
        q,
      );
    },
    prune: ({ before, keepNewest, limit }) =>
      db.run(sql`
        DELETE FROM ${deviceEvents} WHERE ${deviceEvents.id} IN (
          SELECT ${deviceEvents.id} FROM ${deviceEvents}
          WHERE ${deviceEvents.timestamp} < ${before}
             OR ${deviceEvents.id} <= (SELECT ${deviceEvents.id} FROM ${deviceEvents}
                                        ORDER BY ${deviceEvents.id} DESC LIMIT 1 OFFSET ${keepNewest})
          ORDER BY ${deviceEvents.id} LIMIT ${limit})`).changes,
    count: () =>
      db
        .select({ n: sql<number>`count(*)` })
        .from(deviceEvents)
        .get()?.n ?? 0,
  };
}
