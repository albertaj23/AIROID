/**
 * Migration 0008 (networks), risk N9: a populated 2.1.0 database keeps every row and every account
 * sees exactly the devices and groups it saw before; and the triggers that keep rows in one network.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  CommandPage,
  DeviceListResponse,
  EventPage,
  GroupListResponse,
  LoginResponse,
  MeResponse,
  UserGroupList,
} from '@nexus/contracts';
import { HOME_NETWORK_ID } from '../../src/core/repositories.js';
import { MIGRATIONS_DIR, openDatabase } from '../../src/database/connection.js';
import { createSqliteRepositories } from '../../src/database/repositories/index.js';
import { hashPassword } from '../../src/modules/auth/index.js';
import { createNexusApp } from '../../src/server/app.js';
import { loadConfig } from '../../src/server/config.js';

const TS = '2026-12-23T10:15:30.123Z';
const id = (prefix: string, n: number) => `${prefix}_${String(n).padStart(26, '0')}`;
const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-net-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A database as the 2.1.0 release left it: every migration before networks. */
function oldDatabase(file: string) {
  const folder = tmp();
  fs.cpSync(MIGRATIONS_DIR, folder, { recursive: true });
  const journalFile = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8')) as {
    entries: { tag: string }[];
  };
  const cut = journal.entries.findIndex((e) => e.tag === '0008_networks');
  expect(cut).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, cut);
  fs.writeFileSync(journalFile, JSON.stringify(journal));
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  migrate(drizzle(sqlite), { migrationsFolder: folder });
  return sqlite;
}

const counts = (sqlite: Database.Database): Record<string, number> => {
  const tables = sqlite
    .prepare(
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name != '__drizzle_migrations' order by name",
    )
    .all() as { name: string }[];
  return Object.fromEntries(
    tables.map(({ name }) => [
      name,
      (sqlite.prepare(`select count(*) as n from "${name}"`).get() as { n: number }).n,
    ]),
  );
};

/** [name, role, status] of every account the old hub had. */
const ACCOUNTS = [
  ['owner', 'admin', 'active'],
  ['admin2', 'admin', 'active'],
  ['admin_invited', 'admin', 'invited'],
  ['admin_disabled', 'admin', 'disabled'],
  ['kitchen', 'member', 'active'],
  ['both', 'member', 'active'],
  ['nothing', 'member', 'active'],
  ['member_invited', 'member', 'invited'],
  ['member_disabled', 'member', 'disabled'],
] as const;
const userId = (name: string) => id('usr', ACCOUNTS.findIndex(([n]) => n === name) + 1);
const KITCHEN = id('grp', 1);
const OFFICE = id('grp', 2);
const D_KITCHEN = id('dev', 1);
const D_OFFICE = id('dev', 2);
const D_LOOSE = id('dev', 3);
/** Removed before the upgrade: only its history is left. */
const D_GONE = id('dev', 4);

/** Rows in every table of 2.1.0. */
function populate(sqlite: Database.Database, passwordHash: string) {
  const run = (q: string, ...a: unknown[]) => sqlite.prepare(q).run(...a);
  for (const [name, role, status] of ACCOUNTS)
    run(
      'insert into users (id, username, password_hash, role, status, email, created_at) values (?,?,?,?,?,?,?)',
      userId(name),
      name,
      status === 'invited' ? '' : passwordHash,
      role,
      status,
      `${name}@example.test`,
      TS,
    );
  run(
    "insert into sessions (id, user_id, token_hash, client_type, created_at, last_seen_at, expires_at) values (?,?,'h1','web',?,?,?)",
    id('ses', 1),
    userId('owner'),
    TS,
    TS,
    '2027-12-01T00:00:00.000Z',
  );
  run(
    "insert into account_tokens (token_hash, user_id, kind, created_at, expires_at, delivery) values ('t1',?,'invite',?,?,'manual')",
    userId('member_invited'),
    TS,
    TS,
  );
  run(
    "insert into google_identities (sub, user_id, email, linked_at) values ('g1',?,'owner@example.test',?)",
    userId('owner'),
    TS,
  );
  run(
    "insert into account_events (id, type, user_id, username, timestamp) values (?, 'user.created', ?, 'kitchen', ?)",
    id('evt', 90),
    userId('kitchen'),
    TS,
  );
  for (const [i, [dev, name]] of [
    [D_KITCHEN, 'Kitchen lamp'],
    [D_OFFICE, 'Office lamp'],
    [D_LOOSE, 'Loose lamp'],
  ].entries()) {
    run(
      "insert into devices (id, name, type, adapter_type, adapter_config, created_at, updated_at) values (?,?,'light','simulator','{\"tickMs\":0,\"latencyMs\":1}',?,?)",
      dev,
      name,
      TS,
      TS,
    );
    run(
      "insert into device_capabilities (id, device_id, capability_name, capability_type, configuration, position) values (?,?,'power','boolean',?,0)",
      `${dev}/power`,
      dev,
      JSON.stringify({ name: 'power', type: 'boolean', writable: true }),
    );
    run(
      'insert into device_states (id, device_id, state, updated_at) values (?,?,\'{"power":false}\',?)',
      `st_${i}`,
      dev,
      TS,
    );
  }
  run(
    "insert into udp_device_keys (device_id, ciphertext, nonce, created_at) values (?,'c','n',?)",
    D_LOOSE,
    TS,
  );
  for (const [g, name] of [
    [KITCHEN, 'Kitchen'],
    [OFFICE, 'Office'],
  ])
    run(
      'insert into device_groups (id, name, created_at, updated_at) values (?,?,?,?)',
      g,
      name,
      TS,
      TS,
    );
  run('insert into device_group_members (group_id, device_id) values (?,?)', KITCHEN, D_KITCHEN);
  run('insert into device_group_members (group_id, device_id) values (?,?)', OFFICE, D_OFFICE);
  // "Everyone" from 0006 is there already; two more user groups.
  for (const [ug, name, grants, members] of [
    [id('ugr', 2), 'Cooks', [KITCHEN], ['kitchen', 'both', 'member_disabled', 'member_invited']],
    [id('ugr', 3), 'Clerks', [OFFICE], ['both']],
  ] as const) {
    run(
      'insert into user_groups (id, name, created_at, updated_at) values (?,?,?,?)',
      ug,
      name,
      TS,
      TS,
    );
    for (const g of grants)
      run('insert into user_group_grants (user_group_id, group_id) values (?,?)', ug, g);
    for (const m of members)
      run('insert into user_group_members (user_group_id, user_id) values (?,?)', ug, userId(m));
  }
  const events: [number, string | null, string][] = [
    [1, null, 'server.started'],
    [2, D_KITCHEN, 'device.registered'],
    [3, D_OFFICE, 'device.registered'],
    [4, D_LOOSE, 'device.registered'],
    [5, D_GONE, 'device.registered'],
    [6, D_GONE, 'device.removed'],
  ];
  for (const [n, dev, type] of events)
    run(
      'insert into device_events (id, device_id, event_type, timestamp) values (?,?,?,?)',
      id('evt', n),
      dev,
      type,
      TS,
    );
  for (const [n, dev] of [
    [1, D_KITCHEN],
    [2, D_GONE],
  ] as const)
    run(
      "insert into commands (id, device_id, command_type, payload, execution_status, created_at, completed_at) values (?,?,'toggle',?,'succeeded',?,?)",
      id('cmd', n),
      dev,
      JSON.stringify({ type: 'toggle', capability: 'power' }),
      TS,
      TS,
    );
}

/** What 2.1.0 showed an account: admins everything, members their user groups' grants. */
function seenBefore(sqlite: Database.Database, name: string) {
  const role = ACCOUNTS.find(([n]) => n === name)![1];
  const column = (q: string, ...a: unknown[]) =>
    (sqlite.prepare(q).all(...a) as { id: string }[]).map((r) => r.id).sort();
  if (role === 'admin')
    return {
      groups: column('select id from device_groups'),
      devices: column('select id from devices'),
    };
  const groups = column(
    'select distinct g.group_id as id from user_group_grants g join user_group_members m on m.user_group_id = g.user_group_id where m.user_id = ?',
    userId(name),
  );
  const devices = column(
    'select distinct d.device_id as id from device_group_members d join user_group_grants g on g.group_id = d.group_id join user_group_members m on m.user_group_id = g.user_group_id where m.user_id = ?',
    userId(name),
  );
  return { groups, devices };
}

describe('migration 0008: networks (N9)', () => {
  it('[ADR-0015][NFR-REL-03] a populated 2.1.0 hub keeps every row and every account’s view', async () => {
    const dataDir = tmp();
    const file = path.join(dataDir, 'nexus.db');
    const password = randomBytes(15).toString('base64url');
    const old = oldDatabase(file);
    populate(old, await hashPassword(password));
    const before = counts(old);
    // Every table of 2.1.0 has rows, so none is verified by being empty.
    expect(Object.entries(before).filter(([, n]) => n === 0)).toEqual([]);
    const views = Object.fromEntries(ACCOUNTS.map(([n]) => [n, seenBefore(old, n)]));
    old.close();

    const h = openDatabase(file);
    const after = counts(h.sqlite);
    console.warn(`0008 upgrade rows before ${JSON.stringify(before)}`);
    console.warn(`0008 upgrade rows after  ${JSON.stringify(after)}`);
    expect(after).toEqual({
      ...before,
      access_codes: 0,
      bridges: 0,
      networks: 1,
      network_members: 9,
    });
    expect(h.sqlite.pragma('foreign_key_check')).toEqual([]);
    for (const t of [
      'devices',
      'device_groups',
      'user_groups',
      'device_events',
      'commands',
      'account_events',
    ])
      expect(
        h.sqlite.prepare(`select distinct network_id as n from ${t}`).all(),
        `${t} moved into Home`,
      ).toEqual([{ n: HOME_NETWORK_ID }]);

    const repos = createSqliteRepositories(h);
    const role = (name: string) => repos.networks.member(HOME_NETWORK_ID, userId(name));
    for (const [name, hubRole, status] of ACCOUNTS)
      expect(role(name), name).toMatchObject({
        role: hubRole === 'admin' && status !== 'disabled' ? 'admin' : 'member',
        status: 'active',
      });
    expect(
      h.sqlite
        .prepare('select sum(auto_add_members) as a, sum(auto_grant_groups) as g from user_groups')
        .get(),
    ).toEqual({ a: 0, g: 0 });

    // The copy made before upgrading: private, and still the old schema with the same rows.
    const backup = `${file}.before-0008`;
    expect(h.backup).toBe(backup);
    expect(fs.statSync(backup).mode & 0o777).toBe(0o600);
    const copy = new Database(backup, { readonly: true });
    expect(counts(copy)).toEqual(before);
    copy.close();
    h.close();
    const again = openDatabase(file);
    expect(again.backup).toBeUndefined();
    again.close();

    // The upgraded hub, through the API.
    const nexus = await createNexusApp(
      { ...loadConfig({ NEXUS_DATA_DIR: dataDir }), webDistDir: path.join(dataDir, 'no-web') },
      { env: {} },
    );
    try {
      await nexus.app.ready();
      let ip = 1;
      const evidence: Record<string, unknown> = {};
      for (const [name, hubRole, status] of ACCOUNTS) {
        if (status !== 'active') continue;
        const login = await nexus.app.inject({
          method: 'POST',
          url: `${API_PREFIX}/auth/login`,
          remoteAddress: `10.9.0.${ip++}`,
          payload: { username: name, password, clientType: 'android' },
        });
        const token = LoginResponse.parse(login.json()).token!;
        const get = async (p: string) => {
          const res = await nexus.app.inject({
            method: 'GET',
            url: `${API_PREFIX}${p}`,
            headers: { authorization: `Bearer ${token}` },
          });
          return { status: res.statusCode, body: res.json() as unknown };
        };
        const devices = DeviceListResponse.parse((await get('/devices')).body)
          .items.map((d) => d.id)
          .sort();
        const groups = GroupListResponse.parse((await get('/groups')).body)
          .items.map((g) => g.id)
          .sort();
        expect({ groups, devices }, name).toEqual(views[name]);
        evidence[name] = { before: views[name], after: { groups, devices } };
        const me = MeResponse.parse((await get('/auth/me')).body);
        expect(me.access!.admin, name).toBe(hubRole === 'admin');
        expect([...me.access!.deviceGroupIds].sort(), name).toEqual(views[name]!.groups);

        const events = EventPage.parse((await get('/events?limit=200')).body).items;
        const old = events.filter((e) => e.timestamp === TS).map((e) => e.id);
        const gone = await get(`/devices/${D_GONE}/commands`);
        if (hubRole === 'admin') {
          expect(old.sort(), name).toEqual([1, 2, 3, 4, 5, 6].map((n) => id('evt', n)));
          expect(CommandPage.parse(gone.body).items).toHaveLength(1);
          expect((await get(`/commands/${id('cmd', 2)}`)).status).toBe(200);
          const ugs = UserGroupList.parse((await get('/user-groups')).body).items;
          expect(ugs.map((u) => u.name).sort()).toEqual(['Clerks', 'Cooks', 'Everyone']);
        } else {
          for (const e of events) expect(views[name]!.devices, name).toContain(e.deviceId);
          expect(gone.status, name).toBe(404);
          expect((await get(`/commands/${id('cmd', 2)}`)).status).toBe(404);
        }
      }
      console.warn(`0008 upgrade views ${JSON.stringify(evidence)}`);
    } finally {
      await nexus.app.close();
    }
  });

  it('[ADR-0015] a new hub has Home, no backup, and no automatic "Everyone"', () => {
    const file = path.join(tmp(), 'nexus.db');
    const h = openDatabase(file);
    try {
      expect(h.backup).toBeUndefined();
      expect(fs.existsSync(`${file}.before-0008`)).toBe(false);
      expect(createSqliteRepositories(h).networks.list()).toMatchObject([
        { id: HOME_NETWORK_ID, name: 'Home', approveJoins: false },
      ]);
    } finally {
      h.close();
    }
  });

  it('[NFR-SEC-01] no table is rebuilt', () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, '0008_networks.sql'), 'utf8');
    expect(sql).not.toMatch(/__new_|DROP TABLE|RENAME TO/i);
  });
});

describe('migration 0008: triggers (N3)', () => {
  const fresh = () => {
    const h = openDatabase(path.join(tmp(), 'nexus.db'));
    const run = (q: string, ...a: unknown[]) => h.sqlite.prepare(q).run(...a);
    run("insert into networks (id, name, created_at, updated_at) values ('n2','B',?,?)", TS, TS);
    const device = (d: string, net: string | null) =>
      run(
        "insert into devices (id, name, type, adapter_type, created_at, updated_at, network_id) values (?,'d','light','simulator',?,?,?)",
        d,
        TS,
        TS,
        net,
      );
    const group = (g: string, net: string | null) =>
      run(
        'insert into device_groups (id, name, created_at, updated_at, network_id) values (?,?,?,?,?)',
        g,
        g,
        TS,
        TS,
        net,
      );
    const userGroup = (g: string, net: string | null) =>
      run(
        'insert into user_groups (id, name, created_at, updated_at, network_id) values (?,?,?,?,?)',
        g,
        g,
        TS,
        TS,
        net,
      );
    return { h, run, device, group, userGroup };
  };

  it('[NFR-SEC-01] devices and both group tables need a network, which never changes', () => {
    const { h, run, device, group, userGroup } = fresh();
    try {
      expect(() => device('d0', null)).toThrow(/network is required/);
      expect(() => group('g0', null)).toThrow(/network is required/);
      expect(() => userGroup('u0', null)).toThrow(/network is required/);
      expect(() => device('d0', 'n9')).toThrow(/FOREIGN KEY/);
      device('d1', HOME_NETWORK_ID);
      group('g1', HOME_NETWORK_ID);
      userGroup('u1', HOME_NETWORK_ID);
      for (const t of ['devices', 'device_groups', 'user_groups'])
        for (const value of ['n2', null])
          expect(() => run(`update ${t} set network_id = ?`, value), t).toThrow(/cannot change/);
    } finally {
      h.close();
    }
  });

  it('[NFR-SEC-01] no membership or grant crosses networks', () => {
    const { h, run, device, group, userGroup } = fresh();
    try {
      device('d1', HOME_NETWORK_ID);
      device('d2', 'n2');
      group('g1', HOME_NETWORK_ID);
      group('g2', 'n2');
      userGroup('u1', HOME_NETWORK_ID);
      const member = (g: string, d: string) =>
        run('insert into device_group_members (group_id, device_id) values (?,?)', g, d);
      const grant = (u: string, g: string) =>
        run('insert into user_group_grants (user_group_id, group_id) values (?,?)', u, g);
      expect(() => member('g1', 'd2')).toThrow(/same network/);
      expect(() => member('g2', 'd1')).toThrow(/same network/);
      expect(() => grant('u1', 'g2')).toThrow(/same network/);
      member('g1', 'd1');
      grant('u1', 'g1');
      expect(() => run("update device_group_members set device_id = 'd2'")).toThrow(/same network/);
      expect(() => run("update device_group_members set group_id = 'g2'")).toThrow(/same network/);
      expect(() => run("update user_group_grants set group_id = 'g2'")).toThrow(/same network/);
      expect(() =>
        run("insert or replace into device_group_members (group_id, device_id) values ('g2','d1')"),
      ).toThrow(/same network/);
    } finally {
      h.close();
    }
  });

  it('[NFR-SEC-01] a join code belongs to a network and a hub code to none', () => {
    const { h, run } = fresh();
    try {
      const code = (i: string, kind: string, net: string | null) =>
        run(
          'insert into access_codes (id, kind, network_id, code_mac, created_at) values (?,?,?,?,?)',
          i,
          kind,
          net,
          i,
          TS,
        );
      code('a', 'hub', null);
      code('b', 'join', 'n2');
      expect(() => code('c', 'hub', 'n2')).toThrow(/CHECK/);
      expect(() => code('d', 'join', null)).toThrow(/CHECK/);
    } finally {
      h.close();
    }
  });
});
