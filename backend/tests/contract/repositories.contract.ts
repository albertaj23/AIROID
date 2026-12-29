/**
 * Repository contract suite (A-004). Every Repositories implementation must pass this unchanged:
 *   runRepositoryContract('memory', () => ({ repos: createMemoryRepositories() }))
 *   runRepositoryContract('sqlite', () => { const h = openDatabase(tmp); return { repos: createSqliteRepositories(h), close: h.close } })  // BE-001
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Capability, CommandRecord, EventRecord } from '@nexus/contracts';
import { NexusError } from '../../src/core/errors.js';
import { SequentialIdGen } from '../../src/core/ids.js';
import { HOME_NETWORK_ID, type NewDevice, type Repositories } from '../../src/core/repositories.js';

export interface RepoHarness {
  repos: Repositories;
  close?: () => void;
}

const T = (n: number) => `2026-12-23T10:00:${String(n).padStart(2, '0')}.000Z`;
const power: Capability = { name: 'power', type: 'boolean', writable: true };
const brightness: Capability = {
  name: 'brightness',
  type: 'integer',
  min: 0,
  max: 100,
  writable: true,
};

export function runRepositoryContract(name: string, factory: () => RepoHarness): void {
  describe(`repository contract: ${name}`, () => {
    let h: RepoHarness;
    let r: Repositories;
    let ids: SequentialIdGen;
    beforeEach(() => {
      h = factory();
      r = h.repos;
      ids = new SequentialIdGen();
    });
    afterEach(() => h.close?.());

    const newDevice = (over: Partial<NewDevice> = {}): NewDevice => ({
      id: ids.next('device'),
      stateId: ids.next('device').replace('dev_', 'st_'),
      name: 'Bedroom Light',
      type: 'light',
      connection: 'simulator',
      capabilities: [power, brightness],
      metadata: { room: 'bedroom' },
      adapterConfig: { profile: 'light' },
      groupIds: [],
      status: 'online',
      initialState: { power: false, brightness: 0 },
      at: T(1),
      ...over,
    });
    const group = (name: string, deviceIds: string[] = []) =>
      r.groups.create({ id: ids.next('group'), name, deviceIds, at: T(2) });
    const expectNexus = (fn: () => unknown, code: string) => {
      try {
        fn();
      } catch (e) {
        expect(e).toBeInstanceOf(NexusError);
        expect((e as NexusError).code).toBe(code);
        return;
      }
      throw new Error(`expected NexusError ${code}`);
    };

    describe('devices', () => {
      it('[FR-DEV-01][FR-DEV-03] create stores the device with a version-0 state', () => {
        const d = r.devices.create(newDevice());
        expect(d).toMatchObject({
          name: 'Bedroom Light',
          type: 'light',
          connection: 'simulator',
          status: 'online',
          rev: 1,
          groupIds: [],
        });
        expect(d.capabilities).toEqual([power, brightness]);
        expect(d.state).toMatchObject({
          version: 0,
          reported: { power: false, brightness: 0 },
          desired: {},
        });
        expect(r.devices.get(d.id)).toEqual({ ...d, state: undefined });
        expect(r.devices.get(d.id, { withState: true })?.state?.version).toBe(0);
      });
      it('[FR-DEV-02] rejects a duplicate id', () => {
        const d = newDevice();
        r.devices.create(d);
        expectNexus(() => r.devices.create(d), 'CONFLICT');
      });
      it('[FR-DEV-07] create with groups; unknown group → NOT_FOUND and nothing written', () => {
        const g = group('Bedroom');
        const d = r.devices.create(newDevice({ groupIds: [g.id] }));
        expect(d.groupIds).toEqual([g.id]);
        expect(r.groups.get(g.id)?.deviceIds).toEqual([d.id]);
        const bad = newDevice({ groupIds: ['grp_00000000000000000000000ZZZ'] });
        expectNexus(() => r.devices.create(bad), 'NOT_FOUND');
        expect(r.devices.get(bad.id)).toBeUndefined();
        expect(r.states.get(bad.id)).toBeUndefined();
      });
      it('list is in registration order and filters by type and group', () => {
        const g = group('G');
        const a = r.devices.create(newDevice({ name: 'A' }));
        const b = r.devices.create(newDevice({ name: 'B', type: 'sensor', groupIds: [g.id] }));
        expect(r.devices.list().map((d) => d.id)).toEqual([a.id, b.id]);
        expect(r.devices.list({ type: 'sensor' }).map((d) => d.id)).toEqual([b.id]);
        expect(r.devices.list({ groupId: g.id }).map((d) => d.id)).toEqual([b.id]);
        expect(r.devices.list({ withState: true })[0]?.state?.deviceId).toBe(a.id);
        expect(r.devices.list()[0]?.state).toBeUndefined();
      });
      it('[FR-DEV-04] update bumps rev and updatedAt, keeps capabilities, replaces groups', () => {
        const g1 = group('One');
        const g2 = group('Two');
        const d = r.devices.create(newDevice({ groupIds: [g1.id] }));
        const u = r.devices.update(
          d.id,
          { name: 'Lamp', metadata: { room: 'study' }, groupIds: [g2.id] },
          T(9),
        );
        expect(u).toMatchObject({
          name: 'Lamp',
          metadata: { room: 'study' },
          rev: 2,
          updatedAt: T(9),
          groupIds: [g2.id],
        });
        expect(u?.capabilities).toEqual(d.capabilities);
        expect(r.groups.get(g1.id)?.deviceIds).toEqual([]);
        expect(
          r.devices.update('dev_00000000000000000000000ZZZ', { name: 'x' }, T(9)),
        ).toBeUndefined();
      });
      it('[FR-DEV-05] delete cascades to state and membership', () => {
        const g = group('G');
        const d = r.devices.create(newDevice({ groupIds: [g.id] }));
        expect(r.devices.delete(d.id)).toBe(true);
        expect(r.devices.get(d.id)).toBeUndefined();
        expect(r.states.get(d.id)).toBeUndefined();
        expect(r.groups.get(g.id)?.deviceIds).toEqual([]);
        expect(r.devices.delete(d.id)).toBe(false);
      });
      it('returns copies', () => {
        const d = r.devices.create(newDevice());
        d.capabilities.push({ name: 'x', type: 'boolean', writable: false });
        d.metadata.room = 'hacked';
        expect(r.devices.get(d.id)?.capabilities).toHaveLength(2);
        expect(r.devices.get(d.id)?.metadata.room).toBe('bedroom');
      });
    });

    describe('UDP device keys and capabilities (ADR-0013)', () => {
      const key = (deviceId: string) => ({
        deviceId,
        ciphertext: 'Y2lwaGVy',
        nonce: 'bm9uY2U=',
        createdAt: T(1),
      });

      it('setCapabilities replaces the list in order and bumps rev', () => {
        const d = r.devices.create(newDevice({ capabilities: [], initialState: {} }));
        expect(d.capabilities).toEqual([]);
        const next = r.devices.setCapabilities(d.id, [brightness, power], T(3))!;
        expect(next.capabilities).toEqual([brightness, power]);
        expect([next.rev, next.updatedAt]).toEqual([2, T(3)]);
        expect(r.devices.setCapabilities(d.id, [power], T(4))!.capabilities).toEqual([power]);
        expect(r.devices.setCapabilities(ids.next('device'), [power], T(4))).toBeUndefined();
      });

      it('one key per device: put replaces, revoke erases, delete cascades', () => {
        const d = r.devices.create(newDevice());
        expect(r.udpKeys.get(d.id)).toBeUndefined();
        r.udpKeys.put(key(d.id));
        expect(r.udpKeys.get(d.id)).toEqual(key(d.id));
        r.udpKeys.put({ ...key(d.id), ciphertext: 'bmV3', rotatedAt: T(2) });
        expect(r.udpKeys.get(d.id)).toMatchObject({ ciphertext: 'bmV3', rotatedAt: T(2) });
        expect(r.udpKeys.revoke(d.id, T(5))).toBe(true);
        expect(r.udpKeys.revoke(d.id, T(6))).toBe(false);
        expect(r.udpKeys.get(d.id)).toMatchObject({ ciphertext: '', nonce: '', revokedAt: T(5) });
        r.udpKeys.put(key(d.id));
        expect(r.udpKeys.get(d.id)!.revokedAt).toBeUndefined();
        r.devices.delete(d.id);
        expect(r.udpKeys.get(d.id)).toBeUndefined();
        expectNexus(() => r.udpKeys.put(key(d.id)), 'NOT_FOUND');
      });
    });

    describe('state (ADR-0004)', () => {
      it('[FR-RT-05] reported change bumps version and reports changed names', () => {
        const d = r.devices.create(newDevice());
        const res = r.states.apply(d.id, { reported: { brightness: 40, power: false } }, T(5));
        expect(res).toMatchObject({ changed: ['brightness'], noop: false, statusChanged: false });
        expect(res?.state).toMatchObject({
          version: 1,
          reported: { power: false, brightness: 40 },
          updatedAt: T(5),
        });
      });
      it('[FR-RT-05] a change that alters nothing is a noop (version unchanged)', () => {
        const d = r.devices.create(newDevice());
        const res = r.states.apply(d.id, { reported: { power: false } }, T(5));
        expect(res).toMatchObject({ noop: true, changed: [] });
        expect(res?.state.version).toBe(0);
        expect(res?.state.updatedAt).toBe(T(1));
      });
      it('[NFR-REL-04] desired is merged, cleared per name or entirely, and bumps the version', () => {
        const d = r.devices.create(newDevice());
        expect(
          r.states.apply(d.id, { desired: { brightness: 80, power: true } }, T(5))?.state,
        ).toMatchObject({ version: 1, desired: { brightness: 80, power: true } });
        expect(
          r.states.apply(d.id, { reported: { brightness: 80 }, clearDesired: ['brightness'] }, T(6))
            ?.state,
        ).toMatchObject({
          version: 2,
          reported: { brightness: 80 },
          desired: { power: true },
        });
        expect(r.states.apply(d.id, { clearDesired: 'all' }, T(7))?.state).toMatchObject({
          version: 3,
          desired: {},
        });
      });
      it('[FR-DEV-06] status change bumps the version and shows on the device', () => {
        const d = r.devices.create(newDevice());
        const res = r.states.apply(d.id, { status: 'offline' }, T(5));
        expect(res).toMatchObject({ status: 'offline', statusChanged: true, noop: false });
        expect(res?.state.version).toBe(1);
        expect(r.devices.get(d.id)?.status).toBe('offline');
        expect(r.states.apply(d.id, { status: 'offline' }, T(6))?.noop).toBe(true);
      });
      it('unknown device → undefined', () => {
        expect(
          r.states.apply('dev_00000000000000000000000ZZZ', { reported: { power: true } }, T(5)),
        ).toBeUndefined();
      });
      it('versions only grow across many changes', () => {
        const d = r.devices.create(newDevice());
        let last = 0;
        for (let i = 1; i <= 20; i++) {
          const v = r.states.apply(d.id, { reported: { brightness: i } }, T(10 + (i % 40)))!.state
            .version;
          expect(v).toBe(last + 1);
          last = v;
        }
      });
    });

    describe('commands', () => {
      const cmd = (deviceId: string, over: Partial<CommandRecord> = {}): CommandRecord => ({
        id: ids.next('command'),
        deviceId,
        request: { type: 'set', capability: 'power', value: true },
        status: 'pending',
        createdAt: T(3),
        ...over,
      });
      it('[FR-CMD-05] create, get, complete once', () => {
        const d = r.devices.create(newDevice());
        const c = cmd(d.id);
        r.commands.create(c);
        expect(r.commands.get(c.id)).toEqual(c);
        const done = r.commands.complete(c.id, {
          status: 'succeeded',
          resultVersion: 4,
          completedAt: T(4),
        });
        expect(done).toMatchObject({ status: 'succeeded', resultVersion: 4, completedAt: T(4) });
        expect(r.commands.complete(c.id, { status: 'failed', completedAt: T(5) })?.status).toBe(
          'succeeded',
        );
        expect(
          r.commands.complete('cmd_00000000000000000000000ZZZ', {
            status: 'failed',
            completedAt: T(5),
          }),
        ).toBeUndefined();
      });
      it('[FR-CMD-07] stores the error of a failed command', () => {
        const d = r.devices.create(newDevice());
        const c = cmd(d.id);
        r.commands.create(c);
        const err = { code: 'ADAPTER_TIMEOUT' as const, message: 'no response' };
        expect(
          r.commands.complete(c.id, { status: 'timed_out', error: err, completedAt: T(9) })?.error,
        ).toEqual(err);
      });
      it('history is newest-first, paged by cursor, and survives device deletion', () => {
        const d = r.devices.create(newDevice());
        const made = Array.from({ length: 5 }, () => {
          const c = cmd(d.id);
          r.commands.create(c);
          return c.id;
        });
        const p1 = r.commands.listByDevice(d.id, { limit: 2 });
        expect(p1.items.map((c) => c.id)).toEqual([made[4], made[3]]);
        expect(p1.nextCursor).toBe(made[3]);
        const p3 = r.commands.listByDevice(d.id, { limit: 2, before: made[1] });
        expect(p3.items.map((c) => c.id)).toEqual([made[0]]);
        expect(p3.nextCursor).toBeUndefined();
        r.devices.delete(d.id);
        expect(r.commands.listByDevice(d.id, { limit: 10 }).items).toHaveLength(5);
      });
      it('[CCR-REV-001] idempotency keys are stored, found per device, and unique per device', () => {
        const d = r.devices.create(newDevice());
        const e = r.devices.create(newDevice());
        const k = 'k_retry_000001';
        const c = cmd(d.id, { idempotencyKey: k });
        r.commands.create(c);
        expect(r.commands.get(c.id)).toEqual(c);
        expect(r.commands.findByIdempotencyKey(d.id, k)).toEqual(c);
        expect(r.commands.findByIdempotencyKey(e.id, k)).toBeUndefined();
        expect(r.commands.findByIdempotencyKey(d.id, 'k_other_000001')).toBeUndefined();
        // same key on another device is a different command
        r.commands.create(cmd(e.id, { idempotencyKey: k }));
        // same key on the same device is refused by the store itself
        expect(() => r.commands.create(cmd(d.id, { idempotencyKey: k }))).toThrow();
        // commands without a key never collide (partial unique index)
        r.commands.create(cmd(d.id));
        r.commands.create(cmd(d.id));
        expect(r.commands.listByDevice(d.id, { limit: 10 }).items).toHaveLength(3);
      });
      it('[BE-009] pruneFinished removes old finished commands only, oldest first', () => {
        const d = r.devices.create(newDevice());
        const oldDone = cmd(d.id, { status: 'succeeded', completedAt: T(2), createdAt: T(1) });
        const oldRejected = cmd(d.id, { status: 'rejected', createdAt: T(1) });
        const oldPending = cmd(d.id, { createdAt: T(1) });
        const recent = cmd(d.id, { status: 'failed', completedAt: T(20), createdAt: T(19) });
        [oldDone, oldRejected, oldPending, recent].forEach((c) => r.commands.create(c));
        expect(r.commands.pruneFinished(T(10), 1)).toBe(1);
        expect(r.commands.get(oldDone.id)).toBeUndefined();
        expect(r.commands.pruneFinished(T(10), 10)).toBe(1);
        expect(r.commands.get(oldRejected.id)).toBeUndefined();
        expect(r.commands.get(oldPending.id)?.status).toBe('pending');
        expect(r.commands.get(recent.id)).toBeDefined();
        expect(r.commands.pruneFinished(T(10), 10)).toBe(0);
      });
      it('[NFR-REL-02] failPending fails only pending commands', () => {
        const d = r.devices.create(newDevice());
        const a = cmd(d.id);
        const b = cmd(d.id);
        r.commands.create(a);
        r.commands.create(b);
        r.commands.complete(b.id, { status: 'succeeded', completedAt: T(4) });
        const failed = r.commands.failPending(
          { code: 'INTERNAL', message: 'server restarted' },
          T(8),
        );
        expect(failed.map((c) => c.id)).toEqual([a.id]);
        expect(failed[0]).toMatchObject({ status: 'failed', error: { code: 'INTERNAL' } });
        expect(r.commands.get(a.id)).toMatchObject({
          status: 'failed',
          completedAt: T(8),
          error: { code: 'INTERNAL' },
        });
        expect(r.commands.get(b.id)?.status).toBe('succeeded');
      });
    });

    describe('events', () => {
      const evt = (over: Partial<EventRecord> = {}): EventRecord => ({
        id: ids.next('event'),
        type: 'device.registered',
        payload: { n: 1 },
        timestamp: T(3),
        ...over,
      });
      it('[FR-LOG-04] newest-first, filters, paging', () => {
        const dev = 'dev_0000000000000000000000000A';
        const e1 = evt({ deviceId: dev });
        const e2 = evt({ type: 'server.started' });
        const e3 = evt({ deviceId: dev, type: 'command.succeeded' });
        [e1, e2, e3].forEach((e) => r.events.append(e));
        expect(r.events.list({ limit: 10 }).items.map((e) => e.id)).toEqual([e3.id, e2.id, e1.id]);
        expect(r.events.list({ limit: 10, deviceId: dev }).items.map((e) => e.id)).toEqual([
          e3.id,
          e1.id,
        ]);
        expect(r.events.list({ limit: 10, type: 'server.started' }).items).toEqual([e2]);
        const p = r.events.list({ limit: 1 });
        expect(p.nextCursor).toBe(e3.id);
        expect(r.events.list({ limit: 5, before: p.nextCursor }).items.map((e) => e.id)).toEqual([
          e2.id,
          e1.id,
        ]);
      });
      it('[BE-009] prune by age and by count, oldest first, in bounded batches', () => {
        const made = Array.from({ length: 10 }, (_, i) => {
          const e = evt({ timestamp: T(i) });
          r.events.append(e);
          return e.id;
        });
        expect(r.events.count()).toBe(10);
        // age: T(0)..T(2) are older than T(3); batch limit 2 → two calls
        expect(r.events.prune({ before: T(3), keepNewest: 100, limit: 2 })).toBe(2);
        expect(r.events.prune({ before: T(3), keepNewest: 100, limit: 2 })).toBe(1);
        expect(r.events.prune({ before: T(3), keepNewest: 100, limit: 2 })).toBe(0);
        // count: keep the newest 4 of the remaining 7
        expect(r.events.prune({ before: T(0), keepNewest: 4, limit: 100 })).toBe(3);
        expect(r.events.list({ limit: 100 }).items.map((e) => e.id)).toEqual(
          made.slice(6).reverse(),
        );
        expect(r.events.prune({ before: T(0), keepNewest: 4, limit: 100 })).toBe(0);
        expect(r.events.prune({ before: T(0), keepNewest: 0, limit: 100 })).toBe(4);
        expect(r.events.count()).toBe(0);
      });
    });

    describe('groups (FR-DEV-07)', () => {
      it('create/list/update/delete; names are unique', () => {
        const b = group('Bedroom');
        const a = group('Attic');
        expect(r.groups.list().map((g) => g.name)).toEqual(['Attic', 'Bedroom']);
        expectNexus(() => group('Bedroom'), 'CONFLICT');
        expectNexus(() => r.groups.update(a.id, { name: 'Bedroom' }, T(5)), 'CONFLICT');
        expect(r.groups.update(a.id, { description: 'Top floor' }, T(5))).toMatchObject({
          name: 'Attic',
          description: 'Top floor',
          updatedAt: T(5),
        });
        expect(r.groups.delete(b.id)).toBe(true);
        expect(r.groups.get(b.id)).toBeUndefined();
        expect(r.groups.update(b.id, { name: 'x' }, T(6))).toBeUndefined();
      });
      it('[FR-DEV-07] addMembers moves only the named devices; members already there are a no-op', () => {
        const d1 = r.devices.create(newDevice());
        const d2 = r.devices.create(newDevice());
        const d3 = r.devices.create(newDevice());
        const a = group('A', [d1.id, d2.id]);
        const b = group('B', [d3.id]);
        const g = r.groups.addMembers(b.id, [d1.id, d1.id], T(6));
        expect(g?.deviceIds).toEqual([d1.id, d3.id].sort());
        expect(g?.updatedAt).toBe(T(6));
        expect(r.groups.get(a.id)?.deviceIds).toEqual([d2.id]);
        expect(r.devices.get(d1.id)?.groupIds).toEqual([b.id]);
        expect(r.groups.addMembers(b.id, [d1.id, d3.id], T(7))?.updatedAt).toBe(T(6));
        expectNexus(
          () => r.groups.addMembers(b.id, [d2.id, 'dev_00000000000000000000000ZZZ'], T(8)),
          'NOT_FOUND',
        );
        const none = r.groups.addMembers('grp_00000000000000000000000ZZZ', [d2.id], T(9));
        expect(none).toBeUndefined();
        expect(r.devices.get(d2.id)?.groupIds).toEqual([a.id]);
      });
      it('[FR-DEV-07] removeMember ungroups one device; non-member or unknown group → undefined', () => {
        const d1 = r.devices.create(newDevice());
        const d2 = r.devices.create(newDevice());
        const g = group('G', [d1.id, d2.id]);
        const other = group('Other');
        expect(r.groups.removeMember(other.id, d1.id, T(5))).toBeUndefined();
        expect(
          r.groups.removeMember('grp_00000000000000000000000ZZZ', d1.id, T(5)),
        ).toBeUndefined();
        const after = r.groups.removeMember(g.id, d1.id, T(6));
        expect(after).toMatchObject({ deviceIds: [d2.id], updatedAt: T(6) });
        expect(r.devices.get(d1.id)?.groupIds).toEqual([]);
        expect(r.groups.removeMember(g.id, d1.id, T(7))).toBeUndefined();
        expect(r.groups.get(g.id)?.updatedAt).toBe(T(6));
      });
      it('setMembers replaces membership; unknown device → NOT_FOUND; deleting a group keeps devices', () => {
        const d1 = r.devices.create(newDevice());
        const d2 = r.devices.create(newDevice());
        const g = group('G', [d1.id]);
        expect(r.groups.setMembers(g.id, [d2.id, d1.id], T(6))?.deviceIds).toEqual(
          [d1.id, d2.id].sort(),
        );
        expectNexus(
          () => r.groups.setMembers(g.id, ['dev_00000000000000000000000ZZZ'], T(7)),
          'NOT_FOUND',
        );
        expect(r.groups.get(g.id)?.deviceIds).toHaveLength(2);
        expect(r.devices.get(d1.id)?.groupIds).toEqual([g.id]);
        r.groups.delete(g.id);
        expect(r.devices.get(d1.id)?.groupIds).toEqual([]);
        expect(r.devices.list()).toHaveLength(2);
      });
    });

    describe('users and sessions (FR-AUTH)', () => {
      it('users: create, find, unique username, password change, count', () => {
        const u = r.users.create({
          id: ids.next('user'),
          username: 'admin',
          passwordHash: 'h1',
          at: T(1),
        });
        expect(u).toMatchObject({ username: 'admin', role: 'admin', passwordHash: 'h1' });
        expect(r.users.findByUsername('admin')?.id).toBe(u.id);
        expect(r.users.findByUsername('nobody')).toBeUndefined();
        expectNexus(
          () =>
            r.users.create({
              id: ids.next('user'),
              username: 'admin',
              passwordHash: 'h',
              at: T(1),
            }),
          'CONFLICT',
        );
        expect(r.users.setPasswordHash(u.id, 'h2')).toBe(true);
        expect(r.users.get(u.id)?.passwordHash).toBe('h2');
        expect(r.users.count()).toBe(1);
      });
      it('sessions: find by token hash, touch, revoke, purge', () => {
        const u = r.users.create({
          id: ids.next('user'),
          username: 'admin',
          passwordHash: 'h',
          at: T(1),
        });
        const base = {
          userId: u.id,
          clientType: 'web' as const,
          createdAt: T(1),
          lastSeenAt: T(1),
        };
        r.sessions.create({
          ...base,
          id: ids.next('session'),
          tokenHash: 'aaa',
          expiresAt: '2026-12-24T00:00:00.000Z',
        });
        r.sessions.create({
          ...base,
          id: ids.next('session'),
          tokenHash: 'bbb',
          expiresAt: '2026-12-01T00:00:00.000Z',
        });
        const s = r.sessions.findByTokenHash('aaa')!;
        r.sessions.touch(s.id, T(30), '2027-01-01T00:00:00.000Z');
        expect(r.sessions.findByTokenHash('aaa')).toMatchObject({
          lastSeenAt: T(30),
          expiresAt: '2027-01-01T00:00:00.000Z',
        });
        expect(r.sessions.revoke(s.id, T(31))).toBe(true);
        expect(r.sessions.revoke(s.id, T(32))).toBe(false);
        expect(r.sessions.findByTokenHash('aaa')?.revokedAt).toBe(T(31));
        expect(r.sessions.deleteExpired('2026-12-23T00:00:00.000Z')).toBe(2);
      });
      it('[FR-AUTH-04] revokeAllForUser signs out every active session of one user (CCR-BE-002-1)', () => {
        const u = r.users.create({
          id: ids.next('user'),
          username: 'a',
          passwordHash: 'h',
          at: T(1),
        });
        const v = r.users.create({
          id: ids.next('user'),
          username: 'b',
          passwordHash: 'h',
          at: T(1),
        });
        const mk = (userId: string, tokenHash: string) =>
          r.sessions.create({
            id: ids.next('session'),
            userId,
            tokenHash,
            clientType: 'android',
            createdAt: T(1),
            lastSeenAt: T(1),
            expiresAt: '2027-01-01T00:00:00.000Z',
          });
        mk(u.id, 'u1');
        mk(u.id, 'u2');
        mk(v.id, 'v1');
        expect(r.sessions.revokeAllForUser(u.id, T(9))).toBe(2);
        expect(r.sessions.findByTokenHash('u1')?.revokedAt).toBe(T(9));
        expect(r.sessions.findByTokenHash('v1')?.revokedAt).toBeUndefined();
        expect(r.sessions.revokeAllForUser(u.id, T(10))).toBe(0);
        expect(r.sessions.findByTokenHash('bbb')).toBeUndefined();
      });
      it('[ADR-0008] users: roles, list oldest first, admin count, delete removes their sessions', () => {
        const a = r.users.create({
          id: ids.next('user'),
          username: 'a',
          passwordHash: 'h',
          at: T(1),
        });
        const m = r.users.create({
          id: ids.next('user'),
          username: 'm',
          passwordHash: 'h',
          at: T(2),
          role: 'member',
        });
        expect(a.role).toBe('admin');
        expect(m.role).toBe('member');
        expect(r.users.list().map((u) => u.username)).toEqual(['a', 'm']);
        expect(r.users.countAdmins()).toBe(1);
        expect(r.users.setRole(m.id, 'admin')?.role).toBe('admin');
        expect(r.users.countAdmins()).toBe(2);
        expect(r.users.setRole(ids.next('user'), 'admin')).toBeUndefined();
        r.sessions.create({
          id: ids.next('session'),
          userId: m.id,
          tokenHash: 'm1',
          clientType: 'web',
          createdAt: T(3),
          lastSeenAt: T(3),
          expiresAt: '2027-01-01T00:00:00.000Z',
        });
        expect(r.users.delete(m.id)).toBe(true);
        expect(r.users.delete(m.id)).toBe(false);
        expect(r.users.get(m.id)).toBeUndefined();
        expect(r.sessions.findByTokenHash('m1')).toBeUndefined();
        expect(r.users.count()).toBe(1);
      });
      it('[ADR-0008] sessions: get and listForUser (oldest first, revoked included)', () => {
        const u = r.users.create({
          id: ids.next('user'),
          username: 'u',
          passwordHash: 'h',
          at: T(1),
        });
        const mk = (tokenHash: string, at: string) => {
          const id = ids.next('session');
          r.sessions.create({
            id,
            userId: u.id,
            tokenHash,
            clientType: 'android',
            createdAt: at,
            lastSeenAt: at,
            expiresAt: '2027-01-01T00:00:00.000Z',
          });
          return id;
        };
        const s2 = mk('t2', T(5));
        const s1 = mk('t1', T(4));
        r.sessions.revoke(s2, T(6));
        expect(r.sessions.get(s1)?.tokenHash).toBe('t1');
        expect(r.sessions.get(ids.next('session'))).toBeUndefined();
        expect(r.sessions.listForUser(u.id).map((x) => x.id)).toEqual([s1, s2]);
        expect(r.sessions.listForUser(u.id)[1]?.revokedAt).toBe(T(6));
      });
      it('[ADR-0014] accounts: status, unique email, links, Google identities, account events', () => {
        const at = T(1);
        const a = r.users.create({ id: ids.next('user'), username: 'a', passwordHash: 'h', at });
        expect(a).toMatchObject({ status: 'active' });
        expect(a.email).toBeUndefined();
        const m = r.users.create({
          id: ids.next('user'),
          username: 'm',
          passwordHash: '',
          at,
          role: 'admin',
          status: 'invited',
          email: 'm@example.com',
        });
        expect(r.users.findByEmail('m@example.com')?.id).toBe(m.id);
        expect(r.users.countAdmins()).toBe(1); // an invited admin cannot sign in yet
        expect(() => r.users.setEmail(a.id, 'm@example.com')).toThrow(/email/);
        expect(r.users.setEmail(a.id, 'a@example.com')?.email).toBe('a@example.com');
        expect(r.users.setStatus(m.id, 'active')?.status).toBe('active');
        expect(r.users.countAdmins()).toBe(2);
        expect(r.users.setStatus(ids.next('user'), 'active')).toBeUndefined();

        const token = (hash: string, kind: 'invite' | 'reset') => ({
          tokenHash: hash,
          userId: m.id,
          kind,
          createdAt: at,
          expiresAt: T(9),
          delivery: 'queued' as const,
        });
        r.accountTokens.replace(token('t1', 'invite'));
        r.accountTokens.replace(token('r1', 'reset'));
        r.accountTokens.replace(token('t2', 'invite'));
        expect(r.accountTokens.find('t1')).toBeUndefined(); // replaced
        expect(r.accountTokens.findForUser(m.id, 'invite')?.tokenHash).toBe('t2');
        r.accountTokens.setDelivery('t2', 'failed');
        expect(r.accountTokens.find('t2')?.delivery).toBe('failed');
        expect(r.accountTokens.markUsed('t2', T(2))).toBe(true);
        expect(r.accountTokens.markUsed('t2', T(3))).toBe(false); // single use
        r.accountTokens.deleteForUser(m.id, 'invite');
        expect(r.accountTokens.find('r1')).toBeDefined();

        const identity = { sub: 's1', userId: m.id, email: 'm@example.com', linkedAt: at };
        r.googleIdentities.link(identity);
        expect(r.googleIdentities.findBySub('s1')).toEqual(identity);
        expect(r.googleIdentities.findByUser(m.id)).toEqual(identity);
        expect(() => r.googleIdentities.link({ ...identity, userId: a.id })).toThrow(/linked/);
        expect(() => r.googleIdentities.link({ ...identity, sub: 's2' })).toThrow(/linked/);

        const events = [1, 2, 3].map((n) => ({
          id: ids.next('event'),
          type: 'account.invited' as const,
          userId: m.id,
          username: 'm',
          timestamp: T(n),
          ...(n === 1 ? { actorId: a.id } : {}),
        }));
        events.forEach((e) => r.accountEvents.append(e));
        const first = r.accountEvents.list({ limit: 2 });
        expect(first.items.map((e) => e.id)).toEqual([events[2]!.id, events[1]!.id]);
        expect(r.accountEvents.list({ limit: 2, before: first.nextCursor! }).items).toEqual([
          events[0],
        ]);
        expect(r.accountEvents.prune(T(2), 10)).toBe(1);
        expect(r.accountEvents.prune(T(0), 1)).toBe(1);
        expect(r.accountEvents.list({ limit: 10 }).items.map((e) => e.id)).toEqual([events[2]!.id]);

        // deleting the account takes its links and identity; the history stays
        r.users.delete(m.id);
        expect(r.accountTokens.find('r1')).toBeUndefined();
        expect(r.googleIdentities.findBySub('s1')).toBeUndefined();
        expect(r.googleIdentities.unlink(m.id)).toBe(false);
        expect(r.accountEvents.list({ limit: 10 }).items).toHaveLength(1);
      });
    });

    describe('user groups (ADR-0015)', () => {
      const AT = '2026-12-23T10:00:00.000Z';
      const user = (n: number) =>
        r.users.create({
          id: `usr_${n}`,
          username: `u${n}`,
          passwordHash: 'x',
          at: AT,
          role: 'member',
        });
      const deviceGroup = (n: number) =>
        r.groups.create({ id: `grp_${n}`, name: `G${n}`, deviceIds: [], at: AT });
      const make = (n: number, userIds: string[], deviceGroupIds: string[]) =>
        r.userGroups.create({
          id: `ugr_${n}`,
          name: `UG${n}`,
          userIds,
          deviceGroupIds,
          at: AT,
        });

      it('grants the union of a user’s groups, sorted and without duplicates', () => {
        user(1);
        user(2);
        deviceGroup(1);
        deviceGroup(2);
        make(1, ['usr_1', 'usr_2', 'usr_1'], ['grp_2']);
        make(2, ['usr_1'], ['grp_2', 'grp_1']);
        expect(r.userGroups.grantedGroupIds('usr_1')).toEqual(['grp_1', 'grp_2']);
        expect(r.userGroups.grantedGroupIds('usr_2')).toEqual(['grp_2']);
        expect(r.userGroups.grantedGroupIds('usr_9')).toEqual([]);
        expect(r.userGroups.get('ugr_1')!.userIds).toEqual(['usr_1', 'usr_2']);
        // (SQLite also has the "Everyone" group its migration creates.)
        const names = r.userGroups.list().map((g) => g.name);
        expect(names.filter((n) => n !== 'Everyone')).toEqual(['UG1', 'UG2']);
      });

      it('refuses taken names and unknown ids, writing nothing', () => {
        user(1);
        deviceGroup(1);
        make(1, ['usr_1'], ['grp_1']);
        make(2, [], []);
        expect(() => r.userGroups.update('ugr_2', { name: 'UG1' }, AT)).toThrow(/taken/);
        expect(() => make(1, [], [])).toThrow();
        expect(() => r.transaction(() => r.userGroups.setMembers('ugr_1', ['usr_9'], AT))).toThrow(
          /not found/,
        );
        expect(() => r.transaction(() => r.userGroups.setGrants('ugr_1', ['grp_9'], AT))).toThrow(
          /not found/,
        );
        expect(r.userGroups.get('ugr_1')).toMatchObject({
          userIds: ['usr_1'],
          deviceGroupIds: ['grp_1'],
        });
        expect(r.userGroups.setMembers('ugr_9', [], AT)).toBeUndefined();
      });

      it('deleting a user or a device group removes the membership or grant', () => {
        user(1);
        deviceGroup(1);
        make(1, ['usr_1'], ['grp_1']);
        r.users.delete('usr_1');
        r.groups.delete('grp_1');
        expect(r.userGroups.get('ugr_1')).toMatchObject({ userIds: [], deviceGroupIds: [] });
        expect(r.userGroups.delete('ugr_1')).toBe(true);
        expect(r.userGroups.delete('ugr_1')).toBe(false);
      });
    });

    describe('networks (0008)', () => {
      const AT = T(5);
      const OTHER = 'net_2';
      const person = (n: number) =>
        r.users.create({ id: `usr_${n}`, username: `u${n}`, passwordHash: 'h', at: AT });
      const other = () => r.networks.create({ id: OTHER, name: 'Workshop', at: AT });
      const devGroup = (name: string, networkId?: string, deviceIds: string[] = []) =>
        r.groups.create({
          id: ids.next('group'),
          name,
          deviceIds,
          at: AT,
          ...(networkId ? { networkId } : {}),
        });
      const userGroup = (id: string, over: Record<string, unknown> = {}) =>
        r.userGroups.create({ id, name: id, userIds: [], deviceGroupIds: [], at: AT, ...over });
      const join = (userId: string, networkId = OTHER, status: 'active' | 'pending' = 'active') =>
        r.networks.putMember({ networkId, userId, role: 'member', status, at: AT });

      it('[ADR-0019][ADR-0020] 0009 fields: activity switches, pending email, verify link, actor', () => {
        other();
        person(1);
        person(2);
        expect(r.networks.get(OTHER)!.activityAccess).toBe('members');
        expect(r.networks.update(OTHER, { activityAccess: 'chosen' }, AT)).toMatchObject({
          activityAccess: 'chosen',
        });
        expect(join('usr_1').canSeeActivity).toBe(false);
        const set = r.networks.putMember({
          networkId: OTHER,
          userId: 'usr_1',
          role: 'member',
          status: 'active',
          at: AT,
          canSeeActivity: true,
        });
        expect(set.canSeeActivity).toBe(true);
        expect(join('usr_1').canSeeActivity).toBe(true);

        // Two accounts may wait for one address; neither owns it.
        r.users.setPendingEmail('usr_1', 'a@example.test');
        r.users.setPendingEmail('usr_2', 'a@example.test');
        expect(r.users.get('usr_2')!.pendingEmail).toBe('a@example.test');
        expect(r.users.findByEmail('a@example.test')).toBeUndefined();
        r.users.setPendingEmail('usr_2', undefined);
        expect(r.users.get('usr_2')).not.toHaveProperty('pendingEmail');

        const link = {
          tokenHash: 'v1',
          userId: 'usr_1',
          kind: 'verify' as const,
          createdAt: AT,
          expiresAt: T(9),
          delivery: 'queued' as const,
          email: 'a@example.test',
        };
        r.accountTokens.replace(link);
        expect(r.accountTokens.find('v1')).toEqual(link);

        const d = r.devices.create(newDevice());
        const actor = { id: 'usr_1', username: 'u1' };
        const command: CommandRecord = {
          id: ids.next('command'),
          deviceId: d.id,
          actor,
          request: { type: 'toggle', capability: 'power' },
          status: 'pending',
          createdAt: AT,
        };
        r.commands.create(command);
        r.events.append({
          id: ids.next('event'),
          type: 'command.succeeded',
          deviceId: d.id,
          actor,
          payload: {},
          timestamp: AT,
        });
        expect(r.commands.get(command.id)!.actor).toEqual(actor);
        expect(r.events.list({ limit: 1 }).items[0]!.actor).toEqual(actor);
        // History outlives the account; there is no name left to show.
        r.users.delete('usr_1');
        expect(r.commands.get(command.id)).not.toHaveProperty('actor');
        expect(r.events.list({ limit: 1 }).items[0]).not.toHaveProperty('actor');
      });

      it('[ADR-0015] Home exists, and rows made without a network are in it', () => {
        expect(r.networks.get(HOME_NETWORK_ID)).toMatchObject({
          name: 'Home',
          approveJoins: false,
        });
        const d = r.devices.create(newDevice());
        expect(d.networkId).toBe(HOME_NETWORK_ID);
        expect(r.devices.networkIdOf(d.id)).toBe(HOME_NETWORK_ID);
        expect(devGroup('A').networkId).toBe(HOME_NETWORK_ID);
        expect(userGroup('ugr_1').networkId).toBe(HOME_NETWORK_ID);
      });

      it('[ADR-0015] nothing crosses networks, and a foreign id is not found like an unknown one', () => {
        other();
        const home = r.devices.create(newDevice());
        const away = r.devices.create(newDevice({ networkId: OTHER }));
        const homeGroup = devGroup('Home room');
        const awayGroup = devGroup('Away room', OTHER);
        expectNexus(() => r.devices.create(newDevice({ groupIds: [awayGroup.id] })), 'NOT_FOUND');
        expectNexus(() => r.devices.update(home.id, { groupIds: [awayGroup.id] }, AT), 'NOT_FOUND');
        expectNexus(() => devGroup('X', OTHER, [home.id]), 'NOT_FOUND');
        expectNexus(() => r.groups.setMembers(homeGroup.id, [away.id], AT), 'NOT_FOUND');
        expectNexus(() => r.groups.addMembers(awayGroup.id, [home.id], AT), 'NOT_FOUND');
        expectNexus(() => userGroup('ugr_1', { deviceGroupIds: [awayGroup.id] }), 'NOT_FOUND');
        userGroup('ugr_2');
        expectNexus(() => r.userGroups.setGrants('ugr_2', [awayGroup.id], AT), 'NOT_FOUND');
        expectNexus(() => r.devices.create(newDevice({ networkId: 'net_9' })), 'NOT_FOUND');
        expect(r.devices.list()).toHaveLength(2);
        expect(r.groups.list().flatMap((g) => g.deviceIds)).toEqual([]);
        expect(r.userGroups.get('ugr_1')).toBeUndefined();
        expect(r.userGroups.get('ugr_2')!.deviceGroupIds).toEqual([]);
      });

      it('[FR-DEV-07] group and user-group names are unique per network only', () => {
        other();
        devGroup('Kitchen');
        devGroup('Kitchen', OTHER);
        expectNexus(() => devGroup('Kitchen', OTHER), 'CONFLICT');
        userGroup('ugr_1', { name: 'Family' });
        userGroup('ugr_2', { name: 'Family', networkId: OTHER });
        expectNexus(() => userGroup('ugr_3', { name: 'Family', networkId: OTHER }), 'CONFLICT');
      });

      it('[ADR-0015] memberships: role and status change, joinedAt stays, removal leaves user groups', () => {
        person(1);
        other();
        userGroup('ugr_home', { userIds: ['usr_1'] });
        userGroup('ugr_away', { networkId: OTHER, userIds: ['usr_1'] });
        join('usr_1', OTHER, 'pending');
        r.networks.putMember({
          networkId: OTHER,
          userId: 'usr_1',
          role: 'admin',
          status: 'active',
          at: T(9),
        });
        expect(r.networks.member(OTHER, 'usr_1')).toEqual({
          networkId: OTHER,
          userId: 'usr_1',
          role: 'admin',
          status: 'active',
          joinedAt: AT,
          canSeeActivity: false,
        });
        expect(r.networks.membershipsOf('usr_1').map((m) => m.networkId)).toEqual([OTHER]);
        expect(r.networks.removeMember(OTHER, 'usr_1')).toBe(true);
        expect(r.networks.removeMember(OTHER, 'usr_1')).toBe(false);
        expect(r.userGroups.get('ugr_away')!.userIds).toEqual([]);
        expect(r.userGroups.get('ugr_home')!.userIds).toEqual(['usr_1']);
        expectNexus(() => join('usr_1', 'net_9'), 'NOT_FOUND');
        expectNexus(() => join('usr_9'), 'NOT_FOUND');
        join('usr_1');
        r.users.delete('usr_1');
        expect(r.networks.members(OTHER)).toEqual([]);
      });

      it('[ADR-0015] a member who is removed and added again gets no earlier grants back', () => {
        person(1);
        other();
        const room = devGroup('Room', OTHER);
        userGroup('ugr_auto', { networkId: OTHER, autoAddMembers: true, autoGrantGroups: true });
        userGroup('ugr_family', { networkId: OTHER });
        join('usr_1');
        r.userGroups.setMembers('ugr_family', ['usr_1'], AT);
        r.userGroups.setGrants('ugr_family', [room.id], AT);
        // Narrowed: the automatic group no longer grants the room, nor takes the member back.
        r.userGroups.setGrants('ugr_auto', [], AT);
        r.userGroups.setMembers('ugr_auto', [], AT);
        expect(r.userGroups.grantedGroupIds('usr_1')).toEqual([room.id]);

        r.networks.removeMember(OTHER, 'usr_1');
        join('usr_1');
        expect(r.userGroups.grantedGroupIds('usr_1')).toEqual([]);
        expect(r.userGroups.get('ugr_family')!.userIds).toEqual([]);
        expect(r.userGroups.get('ugr_auto')!.userIds).toEqual([]);
      });

      it('[ADR-0015] a user group can take new members and new device groups until narrowed', () => {
        person(1);
        person(2);
        other();
        userGroup('ugr_1', { networkId: OTHER, autoAddMembers: true, autoGrantGroups: true });
        userGroup('ugr_2', { networkId: OTHER });
        userGroup('ugr_3', { autoAddMembers: true, autoGrantGroups: true });
        join('usr_1', OTHER, 'pending');
        expect(r.userGroups.get('ugr_1')!.userIds).toEqual([]);
        join('usr_1');
        join('usr_2');
        const a = devGroup('A', OTHER);
        const b = devGroup('B', OTHER);
        expect(r.userGroups.get('ugr_1')).toMatchObject({
          userIds: ['usr_1', 'usr_2'],
          deviceGroupIds: [a.id, b.id].sort(),
        });
        expect(r.userGroups.get('ugr_2')).toMatchObject({ userIds: [], deviceGroupIds: [] });
        expect(r.userGroups.get('ugr_3')).toMatchObject({ userIds: [], deviceGroupIds: [] });

        // Narrowing it turns the automatic half off.
        r.userGroups.setMembers('ugr_1', ['usr_1'], AT);
        r.userGroups.setGrants('ugr_1', [a.id], AT);
        person(3);
        join('usr_3');
        devGroup('C', OTHER);
        expect(r.userGroups.get('ugr_1')).toMatchObject({
          userIds: ['usr_1'],
          deviceGroupIds: [a.id],
        });
      });

      it('[ADR-0015] a network with devices stays; deleting it takes what belonged to it', () => {
        person(1);
        other();
        join('usr_1');
        const d = r.devices.create(newDevice({ networkId: OTHER }));
        const g = devGroup('Away', OTHER);
        userGroup('ugr_1', { networkId: OTHER, deviceGroupIds: [g.id] });
        r.events.append({
          id: 'evt_1',
          type: 'device.registered',
          deviceId: d.id,
          payload: {},
          timestamp: AT,
        });
        expectNexus(() => r.networks.delete(OTHER), 'CONFLICT');
        r.devices.delete(d.id);
        expect(r.networks.delete(OTHER)).toBe(true);
        expect(r.networks.delete(OTHER)).toBe(false);
        expect(r.groups.list()).toEqual([]);
        expect(r.userGroups.get('ugr_1')).toBeUndefined();
        expect(r.networks.membershipsOf('usr_1')).toEqual([]);
        expect(r.events.count()).toBe(0);
      });

      it('[FR-LOG-04] history keeps its network after the device is gone', () => {
        other();
        const d = r.devices.create(newDevice({ networkId: OTHER }));
        const h1 = r.devices.create(newDevice());
        r.commands.create({
          id: 'cmd_1',
          deviceId: d.id,
          request: { type: 'toggle', capability: 'power' },
          status: 'pending',
          createdAt: AT,
        });
        const event = (id: string, deviceId?: string) => ({
          id,
          type: 'device.updated' as const,
          ...(deviceId ? { deviceId } : {}),
          payload: {},
          timestamp: AT,
        });
        r.events.append(event('evt_1', d.id));
        r.devices.delete(d.id);
        r.events.append(event('evt_2', d.id));
        r.events.append(event('evt_3'));
        r.events.append(event('evt_4', h1.id));
        expect(r.commands.networkOf('cmd_1')).toBe(OTHER);
        expect(r.commands.networkOfDevice(d.id)).toBe(OTHER);
        expect(r.commands.networkOfDevice(h1.id)).toBeUndefined();
        const seen = (visible: { networkIds: string[]; deviceIds: string[]; hub: boolean }) =>
          r.events.list({ limit: 10, visible }).items.map((e) => e.id);
        expect(seen({ networkIds: [OTHER], deviceIds: [], hub: false })).toEqual([
          'evt_2',
          'evt_1',
        ]);
        expect(seen({ networkIds: [], deviceIds: [h1.id], hub: false })).toEqual(['evt_4']);
        expect(seen({ networkIds: [], deviceIds: [], hub: true })).toEqual(['evt_3']);
        expect(seen({ networkIds: [], deviceIds: [], hub: false })).toEqual([]);
        expect(
          r.events.list({ limit: 10, networkId: HOME_NETWORK_ID }).items.map((e) => e.id),
        ).toEqual(['evt_4']);
      });
    });

    describe('access codes and unused accounts (2.3.0)', () => {
      const AT = T(5);
      const LATER = T(50);
      const code = (id: string, over: Record<string, unknown> = {}) => ({
        id,
        kind: 'hub' as const,
        codeMac: `mac-${id}`,
        createdAt: AT,
        expiresAt: T(40),
        maxUses: 1,
        uses: 0,
        ...over,
      });
      const ids_ = (list: { id: string }[]) => list.map((c) => c.id);

      it('[NFR-SEC-01] a code is used no more often than allowed, nor when expired or revoked', () => {
        r.accessCodes.create(code('acc_1'));
        r.accessCodes.create(code('acc_2', { maxUses: 2 }));
        expect(r.accessCodes.findByMac('mac-acc_1')).toMatchObject({ id: 'acc_1', uses: 0 });
        expect(r.accessCodes.findByMac('mac-none')).toBeUndefined();
        expect(r.accessCodes.use('acc_1', AT)).toBe(true);
        expect(r.accessCodes.use('acc_1', AT)).toBe(false);
        expect(r.accessCodes.use('acc_2', T(40))).toBe(false); // expires exactly then
        expect(r.accessCodes.use('acc_2', AT)).toBe(true);
        expect(r.accessCodes.get('acc_2')!.uses).toBe(1);
        expect(r.accessCodes.revoke('acc_2', AT)).toBe(true);
        expect(r.accessCodes.revoke('acc_2', AT)).toBe(false);
        expect(r.accessCodes.use('acc_2', AT)).toBe(false);
        expect(r.accessCodes.use('acc_9', AT)).toBe(false);
      });

      it('[NFR-SEC-01] lists, revokes by network, purges dead codes; codes go with their network', () => {
        r.networks.create({ id: 'net_2', name: 'Shed', at: AT });
        r.accessCodes.create(code('acc_1'));
        r.accessCodes.create(code('acc_2', { kind: 'join', networkId: 'net_2' }));
        r.accessCodes.create(code('acc_3', { kind: 'join', networkId: HOME_NETWORK_ID }));
        r.accessCodes.create(code('acc_4'));
        expect(ids_(r.accessCodes.listUsable('hub', AT))).toEqual(['acc_4', 'acc_1']);
        expect(ids_(r.accessCodes.listUsable('join', AT, 'net_2'))).toEqual(['acc_2']);
        expectNexus(
          () => r.accessCodes.create(code('acc_5', { kind: 'join', networkId: 'net_9' })),
          'NOT_FOUND',
        );
        expect(r.accessCodes.revokeForNetwork(HOME_NETWORK_ID, AT)).toBe(1);
        expect(r.accessCodes.listUsable('join', AT, HOME_NETWORK_ID)).toEqual([]);
        expect(r.accessCodes.purge(AT)).toBe(1);
        expect(r.accessCodes.get('acc_3')).toBeUndefined();
        r.networks.delete('net_2');
        expect(r.accessCodes.get('acc_2')).toBeUndefined();
        expect(r.accessCodes.purge(LATER)).toBe(2);
      });

      it('[NFR-SEC-01] only an account that was never used is removed as unused', () => {
        const make = (n: number, over: Record<string, unknown> = {}) =>
          r.users.create({
            id: `usr_${n}`,
            username: `u${n}`,
            passwordHash: 'h',
            at: AT,
            role: 'member',
            unusedExpiresAt: T(10),
            ...over,
          });
        for (let n = 1; n <= 8; n++) make(n);
        make(9, { unusedExpiresAt: undefined });
        r.networks.putMember({
          networkId: HOME_NETWORK_ID,
          userId: 'usr_2',
          role: 'member',
          status: 'pending',
          at: AT,
        });
        r.networks.removeMember(HOME_NETWORK_ID, 'usr_2');
        r.googleIdentities.link({ sub: 's', userId: 'usr_3', email: 'a@b.co', linkedAt: AT });
        r.googleIdentities.unlink('usr_3');
        r.users.setRole('usr_4', 'admin');
        r.users.setRole('usr_4', 'member');
        r.users.setStatus('usr_5', 'disabled');
        r.users.setStatus('usr_6', 'invited');
        make(10, { role: 'admin' });
        make(11, { unusedExpiresAt: T(20) });
        expect(r.users.listUnused(T(9))).toEqual([]);
        expect(r.users.listUnused(T(15)).map((u) => u.id)).toEqual(['usr_1', 'usr_7', 'usr_8']);
        for (const n of [2, 3, 4, 5, 6, 9, 10, 11])
          expect(r.users.deleteUnused(`usr_${n}`, T(15)), `usr_${n}`).toBe(false);
        expect(r.users.deleteUnused('usr_1', T(15))).toBe(true);
        expect(r.users.get('usr_1')).toBeUndefined();
        expect(r.users.count()).toBe(10);
      });
    });

    describe('transactions', () => {
      it('rolls back every write when the callback throws', () => {
        const d = newDevice();
        expect(() =>
          r.transaction(() => {
            r.devices.create(d);
            r.states.apply(d.id, { reported: { power: true } }, T(4));
            throw new Error('boom');
          }),
        ).toThrow('boom');
        expect(r.devices.get(d.id)).toBeUndefined();
        expect(r.devices.list()).toEqual([]);
      });
      it('commits and returns the callback value', () => {
        const d = newDevice();
        const v = r.transaction(() => r.devices.create(d).id);
        expect(v).toBe(d.id);
        expect(r.devices.get(d.id)).toBeDefined();
      });
    });
  });
}
