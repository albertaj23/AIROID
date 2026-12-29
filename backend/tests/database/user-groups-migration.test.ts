/** Migration 0006 (ADR-0015): upgrading keeps what members could use, through "Everyone". */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, openDatabase } from '../../src/database/connection.js';
import { createSqliteRepositories } from '../../src/database/repositories/index.js';

const TS = '2026-12-23T10:15:30.123Z';
const EVERYONE = 'ugr_00000000000000000000000001';
const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ug-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A database as the previous release left it: every migration before user groups. */
function oldDatabase(file: string) {
  const folder = tmp();
  fs.cpSync(MIGRATIONS_DIR, folder, { recursive: true });
  const journalFile = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8')) as {
    entries: { tag: string }[];
  };
  const cut = journal.entries.findIndex((e) => e.tag === '0006_user_groups');
  expect(cut).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, cut);
  fs.writeFileSync(journalFile, JSON.stringify(journal));
  const sqlite = new Database(file);
  migrate(drizzle(sqlite), { migrationsFolder: folder });
  return sqlite;
}

describe('migration 0006: user groups', () => {
  it('[ADR-0015] creates "Everyone" with every existing member and device group', () => {
    const file = path.join(tmp(), 'nexus.db');
    const old = oldDatabase(file);
    const user = old.prepare(
      'insert into users (id, username, password_hash, role, status, created_at) values (?,?,?,?,?,?)',
    );
    user.run('usr_a', 'admin', 'x', 'admin', 'active', TS);
    user.run('usr_m', 'member', 'x', 'member', 'active', TS);
    user.run('usr_i', 'invited', '', 'member', 'invited', TS);
    user.run('usr_d', 'disabled', 'x', 'member', 'disabled', TS);
    const group = old.prepare(
      'insert into device_groups (id, name, created_at, updated_at) values (?,?,?,?)',
    );
    group.run('grp_1', 'Kitchen', TS, TS);
    group.run('grp_2', 'Office', TS, TS);
    old.close();

    const h = openDatabase(file);
    try {
      const repos = createSqliteRepositories(h);
      expect(repos.userGroups.list()).toEqual([
        {
          id: EVERYONE,
          name: 'Everyone',
          networkId: 'net_00000000000000000000000001',
          description: expect.any(String),
          userIds: ['usr_d', 'usr_i', 'usr_m'],
          deviceGroupIds: ['grp_1', 'grp_2'],
        },
      ]);
      const stamp = h.sqlite.prepare('select created_at as at from user_groups').get() as {
        at: string;
      };
      expect(stamp.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      // Later device groups are not granted automatically.
      repos.groups.create({ id: 'grp_3', name: 'New', deviceIds: [], at: TS });
      expect(repos.userGroups.grantedGroupIds('usr_m')).toEqual(['grp_1', 'grp_2']);
    } finally {
      h.close();
    }
  });

  it('[ADR-0015] on a new hub "Everyone" exists and is empty', () => {
    const h = openDatabase(path.join(tmp(), 'nexus.db'));
    try {
      expect(createSqliteRepositories(h).userGroups.list()).toMatchObject([
        { id: EVERYONE, userIds: [], deviceGroupIds: [] },
      ]);
    } finally {
      h.close();
    }
  });
});
