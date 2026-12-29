/**
 * The online hub's own copy of its database (WAVE8_PLAN §4.6): `<nexus.db>.daily-YYYY-MM-DD`,
 * made with SQLite's online backup, mode 0600, the newest three kept. It sits beside the database,
 * so it guards against a damaged or emptied database, not against a lost volume.
 */
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { Clock, TimerHandle } from '../core/clock.js';
import type { Logger } from '../core/logger.js';

export const DAILY_COPIES_KEPT = 3;
const MAX_AGE_MS = 24 * 60 * 60_000;
const CHECK_MS = 60 * 60_000;
const PAGES_PER_STEP = 100;

export interface DailyCopy {
  /** Copies now if the newest copy is over a day old, then looks again every hour. */
  start(): void;
  /** Resolves when no copy is being made. */
  idle(): Promise<void>;
  /** Ends the timer and any copy under way. Call before the database is closed. */
  stop(): Promise<void>;
}

export function createDailyCopy(opts: {
  sqlite: Database.Database;
  /** The database file; the copies are named after it. */
  file: string;
  clock: Clock;
  log: Logger;
}): DailyCopy {
  const { sqlite, file, clock, log } = opts;
  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.daily-`;
  const temporary = `${file}.daily.tmp`;
  let timer: TimerHandle | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;

  /** Our own copies, newest first. Nothing else is ever read or deleted. */
  const copies = (): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (e) =>
          e.isFile() &&
          e.name.startsWith(prefix) &&
          /^\d{4}-\d{2}-\d{2}$/.test(e.name.slice(prefix.length)),
      )
      .map((e) => e.name)
      .sort()
      .reverse();

  const due = (): boolean => {
    const [newest] = copies();
    if (!newest) return true;
    return clock.now().getTime() - fs.statSync(path.join(dir, newest)).mtimeMs >= MAX_AGE_MS;
  };

  const copy = async () => {
    if (!due()) return;
    const now = clock.now();
    const target = path.join(dir, `${prefix}${now.toISOString().slice(0, 10)}`);
    fs.rmSync(temporary, { force: true });
    // An empty file first, so the copy is private from its first byte.
    fs.closeSync(fs.openSync(temporary, 'wx', 0o600));
    try {
      await sqlite.backup(temporary, {
        progress: () => {
          if (stopped) throw new Error('stopped');
          return PAGES_PER_STEP;
        },
      });
      fs.utimesSync(temporary, now, now);
      fs.renameSync(temporary, target);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    for (const old of copies().slice(DAILY_COPIES_KEPT)) fs.rmSync(path.join(dir, old));
    log.info({ file: target }, 'daily database copy made');
  };

  const tick = () => {
    timer = undefined;
    running = copy()
      .catch((err: unknown) => {
        if (!stopped) log.error({ err }, 'daily database copy failed');
      })
      .finally(() => {
        running = undefined;
        if (!stopped) timer = clock.setTimeout(tick, CHECK_MS);
      });
  };

  return {
    start() {
      if (!stopped && timer === undefined && !running) tick();
    },
    idle: async () => {
      await running;
    },
    async stop() {
      stopped = true;
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
      await running;
    },
  };
}
