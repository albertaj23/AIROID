/**
 * SQLite device, state and group repositories (BE-001). They share the membership table, so they
 * live together. Every multi-row write runs inside `tx` (better-sqlite3 transaction; nested calls
 * become savepoints), so a failure writes nothing.
 */
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import type {
  AdapterType,
  ConnectionStatus,
  Device,
  DeviceState,
  DeviceType,
  Group,
} from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type {
  DeviceFilter,
  DeviceRepository,
  GroupRepository,
  StateRepository,
  StateChangeResult,
} from '../../core/repositories.js';
import { HOME_NETWORK_ID } from '../../core/repositories.js';
import type { NexusDb } from '../connection.js';
import {
  deviceCapabilities,
  deviceGroupMembers,
  deviceGroups,
  deviceStates,
  devices,
  networks,
  userGroupGrants,
  userGroups,
} from '../schema.js';
import { byIdAsc, chunked, compact, sortKeys } from './shared.js';

export type Tx = <T>(fn: () => T) => T;

type DeviceRow = typeof devices.$inferSelect;
type StateRow = typeof deviceStates.$inferSelect;
type GroupRow = typeof deviceGroups.$inferSelect;

const toState = (r: StateRow): DeviceState => ({
  deviceId: r.deviceId,
  version: r.version,
  reported: sortKeys(r.state),
  desired: sortKeys(r.desired),
  updatedAt: r.updatedAt,
});

export function createDeviceRepositories(
  db: NexusDb,
  tx: Tx,
): { devices: DeviceRepository; states: StateRepository; groups: GroupRepository } {
  // ---------- loading ----------
  const groupIdsByDevice = (ids: string[]) => {
    const m = new Map<string, string[]>();
    const rows = chunked(ids, (c) =>
      db.select().from(deviceGroupMembers).where(inArray(deviceGroupMembers.deviceId, c)).all(),
    );
    for (const r of rows) {
      const list = m.get(r.deviceId) ?? [];
      list.push(r.groupId);
      m.set(r.deviceId, list);
    }
    for (const list of m.values()) list.sort(byIdAsc);
    return m;
  };
  const capabilitiesByDevice = (ids: string[]) => {
    const m = new Map<string, Device['capabilities']>();
    const rows = chunked(ids, (c) =>
      db
        .select({
          deviceId: deviceCapabilities.deviceId,
          configuration: deviceCapabilities.configuration,
        })
        .from(deviceCapabilities)
        .where(inArray(deviceCapabilities.deviceId, c))
        .orderBy(asc(deviceCapabilities.deviceId), asc(deviceCapabilities.position))
        .all(),
    );
    for (const r of rows) {
      const list = m.get(r.deviceId) ?? [];
      list.push(r.configuration);
      m.set(r.deviceId, list);
    }
    return m;
  };
  const statesByDevice = (ids: string[]) => {
    const rows = chunked(ids, (c) =>
      db.select().from(deviceStates).where(inArray(deviceStates.deviceId, c)).all(),
    );
    return new Map(rows.map((r) => [r.deviceId, toState(r)]));
  };
  /** Assembles full Device views with 3–4 queries, whatever the number of rows (no N+1). */
  const views = (rows: DeviceRow[], withState?: boolean): Device[] => {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const caps = capabilitiesByDevice(ids);
    const groups = groupIdsByDevice(ids);
    const states = withState ? statesByDevice(ids) : undefined;
    return rows.map((r) => {
      const d: Device = {
        id: r.id,
        name: r.name,
        type: r.type as DeviceType,
        status: r.connectionStatus,
        connection: r.adapterType as AdapterType,
        capabilities: caps.get(r.id) ?? [],
        metadata: r.metadata,
        adapterConfig: r.adapterConfig,
        groupIds: groups.get(r.id) ?? [],
        rev: r.rev,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
      if (r.networkId) d.networkId = r.networkId;
      const st = states?.get(r.id);
      if (st) d.state = st;
      return d;
    });
  };
  const deviceRow = (id: string) => db.select().from(devices).where(eq(devices.id, id)).get();
  const getDevice = (id: string, withState?: boolean): Device | undefined => {
    const row = deviceRow(id);
    return row ? views([row], withState)[0] : undefined;
  };

  const groupView = (r: GroupRow): Group => {
    const deviceIds = db
      .select({ id: deviceGroupMembers.deviceId })
      .from(deviceGroupMembers)
      .where(eq(deviceGroupMembers.groupId, r.id))
      .all()
      .map((x) => x.id)
      .sort(byIdAsc);
    return compact({
      id: r.id,
      name: r.name,
      description: r.description ?? undefined,
      deviceIds,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      networkId: r.networkId ?? undefined,
    });
  };
  const groupRow = (id: string) =>
    db.select().from(deviceGroups).where(eq(deviceGroups.id, id)).get();

  // ---------- integrity checks (throw before anything is written) ----------
  const requireNetwork = (id: string) => {
    if (!db.select({ id: networks.id }).from(networks).where(eq(networks.id, id)).get())
      throw new NexusError('NOT_FOUND', `Network ${id} not found`, { networkId: id });
  };
  /** A group of another network is not found, like an unknown one. */
  const requireGroups = (ids: string[], networkId: string | null) => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const found = new Set(
      chunked(unique, (c) =>
        db
          .select({ id: deviceGroups.id })
          .from(deviceGroups)
          .where(and(inArray(deviceGroups.id, c), eq(deviceGroups.networkId, networkId!)))
          .all(),
      ).map((r) => r.id),
    );
    for (const g of unique)
      if (!found.has(g)) throw new NexusError('NOT_FOUND', `Group ${g} not found`, { groupId: g });
  };
  const requireDevices = (ids: string[], networkId: string | null) => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const found = new Set(
      chunked(unique, (c) =>
        db
          .select({ id: devices.id })
          .from(devices)
          .where(and(inArray(devices.id, c), eq(devices.networkId, networkId!)))
          .all(),
      ).map((r) => r.id),
    );
    for (const d of unique)
      if (!found.has(d))
        throw new NexusError('NOT_FOUND', `Device ${d} not found`, { deviceId: d });
  };
  const groupNameTaken = (networkId: string | null, name: string, except?: string) =>
    db
      .select({ id: deviceGroups.id })
      .from(deviceGroups)
      .where(
        and(
          eq(deviceGroups.networkId, networkId!),
          eq(deviceGroups.name, name),
          except ? ne(deviceGroups.id, except) : undefined,
        ),
      )
      .get() !== undefined;

  // ---------- devices ----------
  const insertCapabilities = (deviceId: string, capabilities: Device['capabilities']) => {
    if (capabilities.length === 0) return;
    db.insert(deviceCapabilities)
      .values(
        capabilities.map((c, position) => ({
          id: `${deviceId}/${c.name}`,
          deviceId,
          capabilityName: c.name,
          capabilityType: c.type,
          configuration: c,
          position,
        })),
      )
      .run();
  };
  const deviceRepo: DeviceRepository = {
    create: (input) =>
      tx(() => {
        if (deviceRow(input.id)) throw new NexusError('CONFLICT', `Device ${input.id} exists`);
        const networkId = input.networkId ?? HOME_NETWORK_ID;
        requireNetwork(networkId);
        requireGroups(input.groupIds, networkId);
        db.insert(devices)
          .values({
            id: input.id,
            networkId,
            name: input.name,
            type: input.type,
            adapterType: input.connection,
            connectionStatus: input.status,
            metadata: input.metadata,
            adapterConfig: input.adapterConfig,
            rev: 1,
            createdAt: input.at,
            updatedAt: input.at,
          })
          .run();
        insertCapabilities(input.id, input.capabilities);
        db.insert(deviceStates)
          .values({
            id: input.stateId,
            deviceId: input.id,
            state: sortKeys(input.initialState),
            desired: {},
            version: 0,
            updatedAt: input.at,
          })
          .run();
        const groupIds = [...new Set(input.groupIds)];
        if (groupIds.length > 1)
          throw new NexusError('VALIDATION_FAILED', 'A device can be in only one group');
        if (groupIds.length > 0)
          db.insert(deviceGroupMembers)
            .values(groupIds.map((groupId) => ({ groupId, deviceId: input.id })))
            .run();
        return getDevice(input.id, true)!;
      }),
    get: (id, opts) => getDevice(id, opts?.withState),
    groupIdOf: (id) =>
      db
        .select({ groupId: deviceGroupMembers.groupId })
        .from(deviceGroupMembers)
        .where(eq(deviceGroupMembers.deviceId, id))
        .get()?.groupId,
    networkIdOf: (id) =>
      db.select({ networkId: devices.networkId }).from(devices).where(eq(devices.id, id)).get()
        ?.networkId ?? undefined,
    list: (filter: DeviceFilter = {}) => {
      const conds = [];
      if (filter.type) conds.push(eq(devices.type, filter.type));
      if (filter.groupId)
        conds.push(
          inArray(
            devices.id,
            db
              .select({ id: deviceGroupMembers.deviceId })
              .from(deviceGroupMembers)
              .where(eq(deviceGroupMembers.groupId, filter.groupId)),
          ),
        );
      const rows = db
        .select()
        .from(devices)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(asc(devices.id))
        .all();
      return views(rows, filter.withState);
    },
    update: (id, patch, at) =>
      tx(() => {
        const row = deviceRow(id);
        if (!row) return undefined;
        if (patch.groupIds) {
          requireGroups(patch.groupIds, row.networkId);
          const groupIds = [...new Set(patch.groupIds)];
          if (groupIds.length > 1)
            throw new NexusError('VALIDATION_FAILED', 'A device can be in only one group');
          db.delete(deviceGroupMembers).where(eq(deviceGroupMembers.deviceId, id)).run();
          if (groupIds.length > 0)
            db.insert(deviceGroupMembers)
              .values(groupIds.map((groupId) => ({ groupId, deviceId: id })))
              .run();
        }
        db.update(devices)
          .set({
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.type !== undefined ? { type: patch.type } : {}),
            ...(patch.metadata !== undefined ? { metadata: patch.metadata } : {}),
            rev: row.rev + 1,
            updatedAt: at,
          })
          .where(eq(devices.id, id))
          .run();
        return getDevice(id);
      }),
    setCapabilities: (id, capabilities, at) =>
      tx(() => {
        const row = deviceRow(id);
        if (!row) return undefined;
        db.delete(deviceCapabilities).where(eq(deviceCapabilities.deviceId, id)).run();
        insertCapabilities(id, capabilities);
        db.update(devices)
          .set({ rev: row.rev + 1, updatedAt: at })
          .where(eq(devices.id, id))
          .run();
        return getDevice(id);
      }),
    // Capabilities, state and memberships go with the device through ON DELETE CASCADE.
    delete: (id) => db.delete(devices).where(eq(devices.id, id)).run().changes > 0,
  };

  // ---------- state (ADR-0004) ----------
  const stateRepo: StateRepository = {
    get: (deviceId) => {
      const r = db.select().from(deviceStates).where(eq(deviceStates.deviceId, deviceId)).get();
      return r ? toState(r) : undefined;
    },
    apply: (deviceId, change, at): StateChangeResult | undefined =>
      tx(() => {
        const row = deviceRow(deviceId);
        const sr = db.select().from(deviceStates).where(eq(deviceStates.deviceId, deviceId)).get();
        if (!row || !sr) return undefined;
        const reported = { ...sr.state };
        let desired = { ...sr.desired };
        const fingerprint = (status: ConnectionStatus) =>
          JSON.stringify([sortKeys(reported), sortKeys(desired), status]);
        const before = fingerprint(row.connectionStatus);

        const changed: string[] = [];
        for (const [k, v] of Object.entries(change.reported ?? {})) {
          if (reported[k] !== v) changed.push(k);
          reported[k] = v;
        }
        Object.assign(desired, change.desired ?? {});
        if (change.clearDesired === 'all') desired = {};
        else for (const k of change.clearDesired ?? []) delete desired[k];
        const status = change.status ?? row.connectionStatus;
        const statusChanged = status !== row.connectionStatus;

        const noop = fingerprint(status) === before;
        let next = toState(sr);
        if (!noop) {
          next = {
            deviceId,
            version: sr.version + 1,
            reported: sortKeys(reported),
            desired: sortKeys(desired),
            updatedAt: at,
          };
          db.update(deviceStates)
            .set({
              state: next.reported,
              desired: next.desired,
              version: next.version,
              updatedAt: at,
            })
            .where(eq(deviceStates.deviceId, deviceId))
            .run();
          if (statusChanged)
            db.update(devices)
              .set({ connectionStatus: status })
              .where(eq(devices.id, deviceId))
              .run();
        }
        return { state: next, status, changed: changed.sort(byIdAsc), statusChanged, noop };
      }),
  };

  // ---------- groups (FR-DEV-07) ----------
  const replaceMembers = (groupId: string, deviceIds: string[]) => {
    db.delete(deviceGroupMembers).where(eq(deviceGroupMembers.groupId, groupId)).run();
    const unique = [...new Set(deviceIds)];
    // Groups are exclusive (ADR-0011): joining this group moves a device out of its old one.
    if (unique.length > 0)
      db.delete(deviceGroupMembers).where(inArray(deviceGroupMembers.deviceId, unique)).run();
    if (unique.length > 0)
      db.insert(deviceGroupMembers)
        .values(unique.map((deviceId) => ({ groupId, deviceId })))
        .run();
  };
  const groupRepo: GroupRepository = {
    create: (input) =>
      tx(() => {
        const networkId = input.networkId ?? HOME_NETWORK_ID;
        requireNetwork(networkId);
        if (groupNameTaken(networkId, input.name))
          throw new NexusError('CONFLICT', `Group name "${input.name}" is taken`);
        requireDevices(input.deviceIds, networkId);
        db.insert(deviceGroups)
          .values({
            id: input.id,
            networkId,
            name: input.name,
            description: input.description ?? null,
            createdAt: input.at,
            updatedAt: input.at,
          })
          .run();
        replaceMembers(input.id, input.deviceIds);
        const taking = db
          .select({ id: userGroups.id })
          .from(userGroups)
          .where(and(eq(userGroups.networkId, networkId), eq(userGroups.autoGrantGroups, true)))
          .all();
        for (const u of taking)
          db.insert(userGroupGrants).values({ userGroupId: u.id, groupId: input.id }).run();
        return groupView(groupRow(input.id)!);
      }),
    get: (id) => {
      const r = groupRow(id);
      return r ? groupView(r) : undefined;
    },
    list: () =>
      db
        .select()
        .from(deviceGroups)
        .all()
        .sort((a, b) => byIdAsc(a.name, b.name))
        .map(groupView),
    update: (id, patch, at) =>
      tx(() => {
        const row = groupRow(id);
        if (!row) return undefined;
        if (patch.name !== undefined && groupNameTaken(row.networkId, patch.name, id))
          throw new NexusError('CONFLICT', `Group name "${patch.name}" is taken`);
        db.update(deviceGroups)
          .set({
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            updatedAt: at,
          })
          .where(eq(deviceGroups.id, id))
          .run();
        return groupView(groupRow(id)!);
      }),
    setMembers: (id, deviceIds, at) =>
      tx(() => {
        const row = groupRow(id);
        if (!row) return undefined;
        requireDevices(deviceIds, row.networkId);
        replaceMembers(id, deviceIds);
        db.update(deviceGroups).set({ updatedAt: at }).where(eq(deviceGroups.id, id)).run();
        return groupView(groupRow(id)!);
      }),
    addMembers: (id, deviceIds, at) =>
      tx(() => {
        const row = groupRow(id);
        if (!row) return undefined;
        requireDevices(deviceIds, row.networkId);
        const members = new Set(groupView(row).deviceIds);
        const fresh = [...new Set(deviceIds)].filter((d) => !members.has(d));
        if (fresh.length > 0) {
          // Move (ADR-0011): only the named devices leave their old group.
          db.delete(deviceGroupMembers).where(inArray(deviceGroupMembers.deviceId, fresh)).run();
          db.insert(deviceGroupMembers)
            .values(fresh.map((deviceId) => ({ groupId: id, deviceId })))
            .run();
          db.update(deviceGroups).set({ updatedAt: at }).where(eq(deviceGroups.id, id)).run();
        }
        return groupView(groupRow(id)!);
      }),
    removeMember: (id, deviceId, at) =>
      tx(() => {
        const gone = db
          .delete(deviceGroupMembers)
          .where(and(eq(deviceGroupMembers.groupId, id), eq(deviceGroupMembers.deviceId, deviceId)))
          .run().changes;
        if (gone === 0) return undefined;
        db.update(deviceGroups).set({ updatedAt: at }).where(eq(deviceGroups.id, id)).run();
        return groupView(groupRow(id)!);
      }),
    delete: (id) => db.delete(deviceGroups).where(eq(deviceGroups.id, id)).run().changes > 0,
  };

  return { devices: deviceRepo, states: stateRepo, groups: groupRepo };
}
