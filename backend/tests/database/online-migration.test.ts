/**
 * Migration 0009 (online hub, contract 2.4.0): a populated 0008 database keeps every row, gets the
 * documented defaults and keeps the 0008 triggers; and the copy made before upgrading.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, openDatabase } from '../../src/database/connection.js';
import { createSqliteRepositories } from '../../src/database/repositories/index.js';

const TS = '2026-12-28T10:15:30.123Z';
const id = (prefix: string, n: number) => `${prefix}_${String(n).padStart(26, '0')}`;
const HOME = id('net', 1);
const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-online-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A database with every migration before `tag`. */
function databaseBefore(tag: string, file: string) {
  const folder = tmp();
  fs.cpSync(MIGRATIONS_DIR, folder, { recursive: true });
  const journalFile = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8')) as {
    entries: { tag: string }[];
  };
  const cut = journal.entries.findIndex((e) => e.tag === tag);
  expect(cut).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, cut);
  fs.writeFileSync(journalFile, JSON.stringify(journal));
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  migrate(drizzle(sqlite), { migrationsFolder: folder });
  return sqlite;
}

const names = (sqlite: Database.Database, type: 'table' | 'trigger') =>
  (
    sqlite
      .prepare(
        "select name from sqlite_master where type = ? and name not like 'sqlite_%' and name != '__drizzle_migrations' order by name",
      )
      .all(type) as { name: string }[]
  ).map((r) => r.name);

const rows = (sqlite: Database.Database) =>
  Object.fromEntries(
    names(sqlite, 'table').map((t) => [
      t,
      sqlite.prepare(`select * from "${t}" order by 1, 2`).all() as Record<string, unknown>[],
    ]),
  );

/** Rows in every table 0009 alters, and in the tables that hang off them. */
function populate(sqlite: Database.Database) {
  const run = (q: string, ...a: unknown[]) => sqlite.prepare(q).run(...a);
  for (const [n, name] of [
    [1, 'owner'],
    [2, 'member'],
  ] as const)
    run(
      "insert into users (id, username, password_hash, role, status, email, created_at) values (?,?,'h','member','active',?,?)",
      id('usr', n),
      name,
      `${name}@example.test`,
      TS,
    );
  for (const [n, status] of [
    [1, 'active'],
    [2, 'pending'],
  ] as const)
    run(
      "insert into network_members (network_id, user_id, role, status, joined_at) values (?,?,'member',?,?)",
      HOME,
      id('usr', n),
      status,
      TS,
    );
  run(
    "insert into account_tokens (token_hash, user_id, kind, created_at, expires_at, delivery) values ('t1',?,'reset',?,?,'manual')",
    id('usr', 2),
    TS,
    TS,
  );
  run(
    "insert into devices (id, network_id, name, type, adapter_type, created_at, updated_at) values (?,?,'Lamp','light','simulator',?,?)",
    id('dev', 1),
    HOME,
    TS,
    TS,
  );
  run(
    'insert into device_groups (id, network_id, name, created_at, updated_at) values (?,?,?,?,?)',
    id('grp', 1),
    HOME,
    'Kitchen',
    TS,
    TS,
  );
  run(
    'insert into device_group_members (group_id, device_id) values (?,?)',
    id('grp', 1),
    id('dev', 1),
  );
  run(
    'insert into commands (id, device_id, command_type, payload, execution_status, created_at, network_id) values (?,?,\'toggle\',\'{"type":"toggle","capability":"power"}\',\'succeeded\',?,?)',
    id('cmd', 1),
    id('dev', 1),
    TS,
    HOME,
  );
  run(
    "insert into device_events (id, device_id, event_type, timestamp, network_id) values (?,?,'device.registered',?,?)",
    id('evt', 1),
    id('dev', 1),
    TS,
    HOME,
  );
}

const ADDED: Record<string, Record<string, unknown>> = {
  users: { pending_email: null },
  account_tokens: { email: null },
  networks: { activity_access: 'members' },
  network_members: { can_see_activity: 0 },
  commands: { actor_id: null },
  device_events: { actor_id: null },
};

describe('migration 0009', () => {
  it('[ADR-0019][ADR-0020][NFR-REL-03] a populated 0008 database keeps every row, with defaults', () => {
    const file = path.join(tmp(), 'nexus.db');
    const old = databaseBefore('0009_online', file);
    populate(old);
    const before = rows(old);
    const triggers = names(old, 'trigger');
    expect(triggers.length).toBe(10);
    old.close();

    const h = openDatabase(file);
    const after = rows(h.sqlite);
    expect(after).toEqual({
      ...Object.fromEntries(
        Object.entries(before).map(([t, list]) => [t, list.map((r) => ({ ...r, ...ADDED[t] }))]),
      ),
      bridges: [],
    });
    expect(names(h.sqlite, 'trigger')).toEqual(triggers);
    expect(h.sqlite.pragma('foreign_key_check')).toEqual([]);

    const backup = `${file}.before-0009`;
    expect(h.backup).toBe(backup);
    expect(fs.statSync(backup).mode & 0o777).toBe(0o600);
    const copy = new Database(backup, { readonly: true });
    expect(rows(copy)).toEqual(before);
    copy.close();

    const repos = createSqliteRepositories(h);
    expect(repos.networks.get(HOME)).toMatchObject({ activityAccess: 'members' });
    expect(repos.networks.member(HOME, id('usr', 1))).toMatchObject({ canSeeActivity: false });
    expect(repos.commands.get(id('cmd', 1))).not.toHaveProperty('actor');
    h.close();
    const again = openDatabase(file);
    expect(again.backup).toBeUndefined();
    again.close();
  });

  it('[NFR-REL-03] with 0008 and 0009 both due, one copy is made, from before both', () => {
    const file = path.join(tmp(), 'nexus.db');
    const old = databaseBefore('0008_networks', file);
    const before = names(old, 'table');
    old.close();

    const h = openDatabase(file);
    expect(h.backup).toBe(`${file}.before-0008`);
    expect(fs.existsSync(`${file}.before-0009`)).toBe(false);
    expect(names(h.sqlite, 'table')).toContain('bridges');
    const copy = new Database(h.backup!, { readonly: true });
    expect(names(copy, 'table')).toEqual(before);
    copy.close();
    h.close();
  });
});
