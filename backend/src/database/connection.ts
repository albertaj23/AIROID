import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema.js';

export type NexusDb = BetterSQLite3Database<typeof schema>;
export interface DatabaseHandle {
  db: NexusDb;
  sqlite: Database.Database;
  file: string;
  /** The copy made before upgrading an existing database, if one was needed. */
  backup?: string;
  close(): void;
}

/** backend/migrations — same relative location from src/database and dist/database. */
export const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'migrations',
);

/** Upgrades worth a copy, in journal order. */
const BACKUP_BEFORE = ['0008_networks', '0009_online'];

/**
 * Copies an existing database (mode 0600) before a listed migration runs on it. One copy per
 * upgrade, named after the first listed migration that is due: `nexus.db.before-0009` from 0008,
 * `nexus.db.before-0008` from anything older (that copy is from before both). An earlier copy is
 * never overwritten.
 */
function backupIfUpgrading(sqlite: Database.Database, file: string): string | undefined {
  const applied = sqlite
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get()
    ? (sqlite.prepare('select max(created_at) as at from __drizzle_migrations').get() as {
        at: number | null;
      })
    : undefined;
  if (applied?.at === undefined || applied.at === null) return undefined;
  const journal = JSON.parse(
    fs.readFileSync(path.join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: { tag: string; when: number }[] };
  const due = journal.entries.find((e) => BACKUP_BEFORE.includes(e.tag) && e.when > applied.at!);
  if (!due) return undefined;
  const base = `${file}.before-${due.tag.slice(0, 4)}`;
  let target = base;
  for (let n = 1; fs.existsSync(target); n++) target = `${base}.${n}`;
  // VACUUM INTO accepts an empty file, so the copy is private from its first byte.
  fs.closeSync(fs.openSync(target, 'wx', 0o600));
  sqlite.prepare('VACUUM INTO ?').run(target);
  return target;
}

/** A database from before the hub set its umask may be readable by others (F-7). */
function makePrivate(file: string): void {
  if (process.platform === 'win32') return;
  for (const name of [file, `${file}-wal`, `${file}-shm`])
    try {
      if (fs.statSync(name).mode & 0o077) fs.chmodSync(name, 0o600);
    } catch {
      /* not there, or not ours to change */
    }
}

/**
 * Opens (creating if needed) the SQLite database and applies pending migrations.
 * Production and tests use this same path (EXECUTION_PLAN §7.2).
 */
export function openDatabase(file: string): DatabaseHandle {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  const db = drizzle(sqlite, { schema });
  const backup = file === ':memory:' ? undefined : backupIfUpgrading(sqlite, file);
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  if (file !== ':memory:') makePrivate(file);
  return { db, sqlite, file, ...(backup ? { backup } : {}), close: () => sqlite.close() };
}

/** Database file inside the configured data directory. */
export function databaseFile(dataDir: string): string {
  return path.join(dataDir, 'nexus.db');
}
