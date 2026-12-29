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

/** Migrations that move data: an existing database is copied before the first of them runs. */
const BACKUP_BEFORE = ['0008_networks'];

/**
 * Copies the database to `nexus.db.before-0008` (mode 0600) when a data-moving migration is about
 * to run on an existing one. An earlier copy is never overwritten.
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
  return { db, sqlite, file, ...(backup ? { backup } : {}), close: () => sqlite.close() };
}

/** Database file inside the configured data directory. */
export function databaseFile(dataDir: string): string {
  return path.join(dataDir, 'nexus.db');
}
