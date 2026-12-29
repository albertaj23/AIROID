import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CommandRecord,
  Device,
  Group,
  type Capability,
  type EventRecord,
  type CommandRecord as CommandRecordT,
} from '@nexus/contracts';
import { SequentialIdGen } from '../../src/core/ids.js';
import type { NewDevice, Repositories } from '../../src/core/repositories.js';
import { databaseFile, openDatabase, type DatabaseHandle } from '../../src/database/connection.js';
import { createSqliteRepositories } from '../../src/database/repositories/index.js';
import { runRepositoryContract } from '../contract/repositories.contract.js';

const dirs: string[] = [];
const freshFile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-repo-'));
  dirs.push(dir);
  return databaseFile(dir);
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

runRepositoryContract('sqlite', () => {
  const h = openDatabase(freshFile());
  return { repos: createSqliteRepositories(h), close: () => h.close() };
});

const T = (n: number) => `2026-12-23T10:00:${String(n).padStart(2, '0')}.000Z`;
const caps: Capability[] = [
  { name: 'power', type: 'boolean', writable: true, label: 'Power' },
  { name: 'brightness', type: 'integer', min: 0, max: 100, step: 5, unit: '%', writable: true },
  { name: 'temperature', type: 'number', min: -20.5, max: 60, unit: '°C', writable: false },
  { name: 'mode', type: 'enum', values: ['eco', 'comfort', 'boost'], writable: true },
  { name: 'note', type: 'string', maxLength: 140, writable: true },
];

describe('SQLite repositories (BE-001)', () => {
  const handles: DatabaseHandle[] = [];
  afterEach(() => {
    for (const h of handles.splice(0)) if (h.sqlite.open) h.close();
  });
  const open = (file: string) => {
    const h = openDatabase(file);
    handles.push(h);
    return { h, repos: createSqliteRepositories(h) };
  };
  const ids = new SequentialIdGen();
  const newDevice = (over: Partial<NewDevice> = {}): NewDevice => ({
    id: ids.next('device'),
    stateId: `st_${ids.next('device')}`,
    name: 'Thermostat',
    type: 'thermostat',
    connection: 'simulator',
    capabilities: caps,
    metadata: { room: 'hall', floor: 1, smart: true, ratio: 0.25, emoji: 'é ☃' },
    adapterConfig: { profile: 'thermostat', latencyMs: 50, flaky: false },
    groupIds: [],
    status: 'unknown',
    initialState: { power: true, brightness: 40, temperature: 21.5, mode: 'eco', note: 'hi' },
    at: T(1),
    ...over,
  });

  it('[NFR-REL-03] data survives closing and reopening the same file', () => {
    const file = freshFile();
    const a = open(file);
    const g = a.repos.groups.create({
      id: ids.next('group'),
      name: 'Hall',
      description: 'Ground floor',
      deviceIds: [],
      at: T(1),
    });
    const d = a.repos.devices.create(newDevice({ groupIds: [g.id] }));
    a.repos.states.apply(d.id, { reported: { brightness: 80 }, status: 'online' }, T(2));
    const cmd: CommandRecordT = {
      id: ids.next('command'),
      deviceId: d.id,
      request: { type: 'set', capability: 'brightness', value: 80 },
      status: 'pending',
      createdAt: T(2),
    };
    a.repos.commands.create(cmd);
    const evt: EventRecord = {
      id: ids.next('event'),
      type: 'device.registered',
      deviceId: d.id,
      payload: { name: 'Thermostat' },
      timestamp: T(1),
    };
    a.repos.events.append(evt);
    const u = a.repos.users.create({
      id: ids.next('user'),
      username: 'admin',
      passwordHash: '$argon2id$fake',
      at: T(1),
    });
    a.repos.sessions.create({
      id: ids.next('session'),
      userId: u.id,
      tokenHash: 'abc',
      clientType: 'android',
      createdAt: T(1),
      lastSeenAt: T(1),
      expiresAt: '2027-01-22T10:00:00.000Z',
    });
    const before = a.repos.devices.get(d.id, { withState: true });
    a.h.close();

    const b = open(file);
    expect(b.repos.devices.get(d.id, { withState: true })).toEqual(before);
    expect(before?.state).toMatchObject({ version: 1, reported: { brightness: 80 } });
    expect(before?.status).toBe('online');
    expect(b.repos.groups.get(g.id)).toMatchObject({ name: 'Hall', deviceIds: [d.id] });
    expect(b.repos.commands.get(cmd.id)).toEqual(cmd);
    expect(b.repos.events.list({ limit: 5 }).items).toEqual([evt]);
    expect(b.repos.users.findByUsername('admin')?.passwordHash).toBe('$argon2id$fake');
    expect(b.repos.sessions.findByTokenHash('abc')?.clientType).toBe('android');
  });

  it('[FR-DEV-03] JSON columns round-trip exactly and validate against the contract', () => {
    const { repos } = open(freshFile());
    const d = repos.devices.create(newDevice());
    const got = repos.devices.get(d.id, { withState: true })!;
    expect(Device.parse(got)).toEqual(got);
    expect(got.capabilities).toEqual(caps);
    expect(got.metadata).toEqual({
      room: 'hall',
      floor: 1,
      smart: true,
      ratio: 0.25,
      emoji: 'é ☃',
    });
    expect(got.adapterConfig).toEqual({ profile: 'thermostat', latencyMs: 50, flaky: false });
    expect(got.state?.reported).toEqual({
      brightness: 40,
      mode: 'eco',
      note: 'hi',
      power: true,
      temperature: 21.5,
    });

    const cmd: CommandRecordT = {
      id: ids.next('command'),
      deviceId: d.id,
      request: { type: 'toggle', capability: 'power' },
      status: 'pending',
      createdAt: T(3),
    };
    repos.commands.create(cmd);
    const done = repos.commands.complete(cmd.id, {
      status: 'failed',
      error: {
        code: 'ADAPTER_ERROR',
        message: 'boom',
        details: { attempt: 2, nested: { a: [1] } },
      },
      completedAt: T(4),
    })!;
    expect(CommandRecord.parse(done)).toEqual(done);
    expect(done.error?.details).toEqual({ attempt: 2, nested: { a: [1] } });
    expect(done.resultVersion).toBeUndefined();

    const evt: EventRecord = {
      id: ids.next('event'),
      type: 'server.started',
      payload: { bootId: 'boot_x', list: [1, 'two', { three: null }] },
      timestamp: T(5),
    };
    repos.events.append(evt);
    const listed = repos.events.list({ limit: 1 }).items[0]!;
    expect(listed).toEqual(evt);
    expect('deviceId' in listed).toBe(false);
  });

  it('optional fields come back absent, never null (ADR-0007)', () => {
    const { repos } = open(freshFile());
    const g = repos.groups.create({ id: ids.next('group'), name: 'G', deviceIds: [], at: T(1) });
    expect('description' in g).toBe(false);
    expect(Group.parse(g)).toEqual(g);
    const d = repos.devices.create(newDevice());
    const cmd: CommandRecordT = {
      id: ids.next('command'),
      deviceId: d.id,
      request: { type: 'set', capability: 'power', value: false },
      status: 'pending',
      createdAt: T(3),
    };
    repos.commands.create(cmd);
    const got = repos.commands.get(cmd.id)!;
    expect(Object.keys(got).sort()).toEqual(['createdAt', 'deviceId', 'id', 'request', 'status']);
  });

  it('[NFR-REL-04] nested transactions use savepoints: an inner failure keeps the outer writes', () => {
    const { repos } = open(freshFile());
    const outer = newDevice();
    const inner = newDevice();
    repos.transaction(() => {
      repos.devices.create(outer);
      expect(() =>
        repos.transaction(() => {
          repos.devices.create(inner);
          throw new Error('inner');
        }),
      ).toThrow('inner');
    });
    expect(repos.devices.get(outer.id)).toBeDefined();
    expect(repos.devices.get(inner.id)).toBeUndefined();
  });

  it('[FR-RT-05] a state change and its version bump roll back together', () => {
    const { repos } = open(freshFile());
    const d = repos.devices.create(newDevice());
    expect(() =>
      repos.transaction(() => {
        repos.states.apply(d.id, { reported: { brightness: 90 }, status: 'offline' }, T(9));
        throw new Error('abort');
      }),
    ).toThrow('abort');
    const st = repos.states.get(d.id)!;
    expect(st.version).toBe(0);
    expect(st.reported.brightness).toBe(40);
    expect(repos.devices.get(d.id)?.status).toBe('unknown');
  });

  it('failed writes leave nothing behind (unknown group on create, unknown device in group)', () => {
    const { h, repos } = open(freshFile());
    const bad = newDevice({ groupIds: ['grp_00000000000000000000000ZZZ'] });
    expect(() => repos.devices.create(bad)).toThrow(/not found/);
    const count = (t: string) =>
      (h.sqlite.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n;
    expect([count('devices'), count('device_capabilities'), count('device_states')]).toEqual([
      0, 0, 0,
    ]);
    expect(() =>
      repos.groups.create({
        id: ids.next('group'),
        name: 'X',
        deviceIds: ['dev_00000000000000000000000ZZZ'],
        at: T(1),
      }),
    ).toThrow(/not found/);
    expect(count('device_groups')).toBe(0);
  });

  it('[NFR-PERF-01] listing 500 devices with state stays fast', () => {
    const { repos } = open(freshFile());
    const g = repos.groups.create({ id: ids.next('group'), name: 'All', deviceIds: [], at: T(1) });
    seedMany(repos, 500, g.id);
    repos.devices.list({ withState: true }); // warm up statement caches
    // Best of 5: the gate runs every package's tests in parallel, so one sample can be slowed by
    // CPU contention. The minimum still catches real regressions (e.g. an N+1 query per device).
    let ms = Infinity;
    let all = repos.devices.list({ withState: true });
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      all = repos.devices.list({ withState: true });
      ms = Math.min(ms, performance.now() - t0);
    }
    expect(all).toHaveLength(500);
    expect(all.every((d) => d.state && d.capabilities.length === caps.length)).toBe(true);
    expect(all.every((d) => d.groupIds[0] === g.id)).toBe(true);
    expect(ms).toBeLessThan(200);
    // Seeding 500 devices is setup, not the measured part; give it room on a busy machine.
  }, 30_000);

  function seedMany(repos: Repositories, n: number, groupId: string) {
    repos.transaction(() => {
      for (let i = 0; i < n; i++)
        repos.devices.create(newDevice({ name: `D${i}`, groupIds: [groupId] }));
    });
  }
});
