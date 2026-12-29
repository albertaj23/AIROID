/** WAVE8_PLAN §4.6 (BE-020): the online hub's daily database copy. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../src/core/clock.js';
import { silentLogger } from '../../src/core/logger.js';
import { databaseFile, openDatabase } from '../../src/database/connection.js';
import { createDailyCopy } from '../../src/database/dailyCopy.js';

const HOUR = 60 * 60_000;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function setup(at = '2026-12-29T10:00:00.000Z') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-copy-'));
  dirs.push(dir);
  const db = openDatabase(databaseFile(dir));
  const clock = new FakeClock(at);
  const log = { ...silentLogger, error: vi.fn() };
  const daily = createDailyCopy({ sqlite: db.sqlite, file: db.file, clock, log });
  const names = () =>
    fs
      .readdirSync(dir)
      .filter((n) => n.includes('daily'))
      .sort();
  /** Lets `hours` pass an hour at a time, waiting for each copy. */
  const pass = async (hours: number) => {
    for (let i = 0; i < hours; i++) {
      clock.advance(HOUR);
      await daily.idle();
    }
  };
  return { dir, db, clock, log, daily, names, pass };
}

describe('the daily database copy', () => {
  it('[NFR-REL-02] is made at start, private, then daily, and three are kept', async () => {
    const s = setup();
    const keep = ['nexus.db.daily-notes', 'nexus.db.daily-2020-01-01.mine', 'nexus.db.before-0009'];
    for (const name of keep) fs.writeFileSync(path.join(s.dir, name), 'x');
    s.daily.start();
    await s.daily.idle();
    const first = path.join(s.dir, 'nexus.db.daily-2026-12-29');
    expect(fs.statSync(first).mode & 0o777).toBe(0o600);
    await s.pass(23);
    expect(s.names()).toHaveLength(3); // the two other files and one copy
    await s.pass(1 + 3 * 24);
    expect(s.names()).toEqual([
      'nexus.db.daily-2020-01-01.mine',
      'nexus.db.daily-2026-12-31',
      'nexus.db.daily-2027-01-01',
      'nexus.db.daily-2027-01-02',
      'nexus.db.daily-notes',
    ]);
    expect(fs.readdirSync(s.dir)).toContain('nexus.db.before-0009');
    await s.daily.stop();
    s.db.close();
  });

  it('[NFR-REL-02] a restart within a day makes none; an old newest one is replaced', async () => {
    const s = setup();
    s.daily.start();
    await s.daily.stop();
    const again = () =>
      createDailyCopy({ sqlite: s.db.sqlite, file: s.db.file, clock: s.clock, log: s.log });
    const file = path.join(s.dir, 'nexus.db.daily-2026-12-29');
    // stop() ends a copy under way: make the one that the restarts look at
    const one = again();
    one.start();
    await one.idle();
    await one.stop();
    const made = fs.statSync(file).ino;
    s.clock.advance(5 * HOUR);
    const two = again();
    two.start();
    await two.idle();
    await two.stop();
    expect(fs.statSync(file).ino).toBe(made);
    s.clock.advance(20 * HOUR);
    const three = again();
    three.start();
    await three.idle();
    await three.stop();
    expect(s.names()).toContain('nexus.db.daily-2026-12-30');
    expect(s.log.error).not.toHaveBeenCalled();
    s.db.close();
  });

  it('[NFR-REL-02] a failure is logged, leaves nothing behind and is tried again', async () => {
    const s = setup();
    // A folder where the finished copy should go: the rename fails.
    const target = path.join(s.dir, 'nexus.db.daily-2026-12-29');
    fs.mkdirSync(target);
    s.daily.start();
    await s.daily.idle();
    expect(s.log.error).toHaveBeenCalledTimes(1);
    expect(s.names()).toEqual(['nexus.db.daily-2026-12-29']);
    fs.rmdirSync(target);
    await s.pass(1);
    expect(fs.statSync(target).isFile()).toBe(true);
    await s.daily.stop();
    s.clock.advance(100 * HOUR);
    expect(s.names()).toHaveLength(1);
    s.db.close();
  });
});
