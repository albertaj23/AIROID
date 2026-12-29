import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { databaseFile, openDatabase } from '../../../src/database/connection.js';
import { createSqliteRepositories } from '../../../src/database/repositories/index.js';
import { LOGOUT, ME, USERNAME, cookieValue, setupAuth } from './setup.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Every byte the database left on disk (main file, WAL and shared memory). */
const diskBytes = (dir: string) =>
  Buffer.concat(fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f))));

describe('auth on SQLite (NFR-SEC-02)', () => {
  it('[NFR-SEC-02] no plaintext password or session token is ever written to the database files', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-auth-'));
    dirs.push(dir);
    const handle = openDatabase(databaseFile(dir));
    const s = await setupAuth({ repos: createSqliteRepositories(handle) });

    const webRes = await s.login('web');
    expect(webRes.statusCode).toBe(200);
    const web = cookieValue(webRes);
    const android = await s.androidToken();
    expect(
      (await s.t.inject({ method: 'GET', url: ME, cookies: { nexus_session: web } })).statusCode,
    ).toBe(200);
    expect(
      (
        await s.t.inject({
          method: 'POST',
          url: LOGOUT,
          headers: { authorization: `Bearer ${android}` },
        })
      ).statusCode,
    ).toBe(204);
    expect((await s.login('web', 'definitely-wrong-pw')).statusCode).toBe(401);

    const stored = handle.sqlite
      .prepare('select password_hash as h from users where username = ?')
      .get(USERNAME) as { h: string };
    expect(stored.h).toMatch(/^\$argon2id\$/);
    const sessions = handle.sqlite.prepare('select token_hash as t from sessions').all() as {
      t: string;
    }[];
    expect(sessions).toHaveLength(2);
    expect(sessions.every((x) => /^[0-9a-f]{64}$/.test(x.t))).toBe(true);

    const check = () => {
      const bytes = diskBytes(dir);
      expect(bytes.length).toBeGreaterThan(0);
      for (const secret of [s.password, web, android, 'definitely-wrong-pw'])
        expect(bytes.includes(Buffer.from(secret, 'utf8'))).toBe(false);
    };
    check(); // while open (data may still sit in the WAL)
    await s.t.close();
    handle.close();
    check(); // after the WAL is checkpointed into the main file
  });
});
