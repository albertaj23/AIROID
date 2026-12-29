/** Migration 0007 (ADR-0014, contract 2.0.0): the invite-code table goes; accounts stay. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, openDatabase } from '../../src/database/connection.js';

const TS = '2026-12-23T10:15:30.123Z';
const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-inv-'));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A database as the previous release left it: every migration before the drop. */
function oldDatabase(file: string) {
  const folder = tmp();
  fs.cpSync(MIGRATIONS_DIR, folder, { recursive: true });
  const journalFile = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8')) as {
    entries: { tag: string }[];
  };
  const cut = journal.entries.findIndex((e) => e.tag === '0007_drop_invite_codes');
  expect(cut).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, cut);
  fs.writeFileSync(journalFile, JSON.stringify(journal));
  const sqlite = new Database(file);
  migrate(drizzle(sqlite), { migrationsFolder: folder });
  return sqlite;
}

describe('migration 0007: invite codes removed', () => {
  it('[ADR-0014] drops unused and used codes and keeps the accounts made with them', () => {
    const file = path.join(tmp(), 'nexus.db');
    const old = oldDatabase(file);
    old
      .prepare('insert into users (id, username, password_hash, created_at) values (?,?,?,?)')
      .run('usr_m', 'sam', 'x', TS);
    const code = old.prepare(
      'insert into invites (id, code_hash, role, created_by, created_at, expires_at, used_at, used_by) values (?,?,?,?,?,?,?,?)',
    );
    code.run('inv_1', 'h1', 'member', 'usr_a', TS, TS, TS, 'usr_m');
    code.run('inv_2', 'h2', 'admin', 'usr_a', TS, TS, null, null);
    old.close();

    const h = openDatabase(file);
    try {
      expect(
        h.sqlite.prepare("select name from sqlite_master where name like 'invites%'").all(),
      ).toEqual([]);
      expect(h.sqlite.prepare('select username from users').all()).toEqual([{ username: 'sam' }]);
    } finally {
      h.close();
    }
  });
});
