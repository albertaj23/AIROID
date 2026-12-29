import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../../../src/cli/run.js';
import { HOME_NETWORK_ID } from '../../../src/core/repositories.js';
import { databaseFile, openDatabase } from '../../../src/database/connection.js';
import { createSqliteRepositories } from '../../../src/database/repositories/index.js';
import { verifyPassword } from '../../../src/modules/auth/index.js';
import { newPassword } from './setup.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmpDir = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-cli-'));
  dirs.push(d);
  return d;
};

function io(dataDir: string, opts: { stdin?: string; env?: NodeJS.ProcessEnv } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIo = {
    stdin: Readable.from(opts.stdin !== undefined ? [opts.stdin] : []),
    stdout: { write: (s: string) => out.push(s) },
    stderr: { write: (s: string) => err.push(s) },
    env: { NEXUS_DATA_DIR: dataDir, ...opts.env },
  };
  return { cli, out: () => out.join(''), err: () => err.join('') };
}

const userHash = (dataDir: string, username: string) => {
  const h = openDatabase(databaseFile(dataDir));
  try {
    return createSqliteRepositories(h).users.findByUsername(username)?.passwordHash;
  } finally {
    h.close();
  }
};

describe('nexus CLI (FR-AUTH-01, NFR-SEC-05)', () => {
  it('[NFR-SEC-05] user:create reads the password from stdin and stores an argon2id hash', async () => {
    const dir = tmpDir();
    const pw = newPassword();
    const x = io(dir, { stdin: `${pw}\n` });
    expect(await runCli(['user:create', '--username', 'admin', '--password-stdin'], x.cli)).toBe(0);
    expect(x.out()).toMatch(/Created admin user "admin" \(usr_[0-9A-Z]{26}\)/);
    const hash = userHash(dir, 'admin')!;
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(hash, pw)).toBe(true);
    expect(x.out() + x.err()).not.toContain(pw);
  });

  it('[NFR-SEC-02] user:create refuses a duplicate username and a short password', async () => {
    const dir = tmpDir();
    const env = { NEXUS_ADMIN_PASSWORD: newPassword() };
    expect(await runCli(['user:create', '--username', 'admin'], io(dir, { env }).cli)).toBe(0);
    const dup = io(dir, { env });
    expect(await runCli(['user:create', '--username', 'admin'], dup.cli)).toBe(1);
    expect(dup.err()).toMatch(/already exists/);
    const short = io(dir, { stdin: 'short\n' });
    expect(
      await runCli(['user:create', '--username', 'other', '--password-stdin'], short.cli),
    ).toBe(1);
    expect(short.err()).toMatch(/at least 10 characters/);
    expect(userHash(dir, 'other')).toBeUndefined();
  });

  it('[NFR-SEC-02] both user commands apply the password rule; a reset mails a notice', async () => {
    const dir = tmpDir();
    const run = (command: string, password: string, env: NodeJS.ProcessEnv = {}) => {
      const x = io(dir, { env: { NEXUS_ADMIN_PASSWORD: password, ...env } });
      return runCli([command, '--username', 'admin'], x.cli).then((code) => ({ code, x }));
    };
    const own = await run('user:create', `admin-${newPassword()}`);
    expect([own.code, own.x.err()]).toEqual([1, expect.stringMatching(/username/)]);
    expect((await run('user:create', newPassword())).code).toBe(0);
    const h = openDatabase(databaseFile(dir));
    const repos = createSqliteRepositories(h);
    repos.users.setEmail(repos.users.findByUsername('admin')!.id, 'wanda@example.com');
    h.close();
    const mine = await run('user:reset-password', `wanda-${newPassword()}`);
    expect([mine.code, mine.x.err()]).toEqual([1, expect.stringMatching(/email/)]);
    const next = newPassword();
    const done = await run('user:reset-password', next, { NEXUS_MAIL_TRANSPORT: 'file' });
    expect([done.code, done.x.err()]).toEqual([0, '']);
    const [file, more] = fs.readdirSync(path.join(dir, 'outbox'));
    expect(more).toBeUndefined();
    const mail = fs.readFileSync(path.join(dir, 'outbox', file!), 'utf8');
    expect(mail).toContain('Subject: Your AIROID password was changed');
    expect(mail).not.toContain(next);
  });

  it('[FR-AUTH-01] user:reset-password replaces the hash (env password source)', async () => {
    const dir = tmpDir();
    const first = newPassword();
    const second = newPassword();
    await runCli(
      ['user:create', '--username', 'admin', '--password-stdin'],
      io(dir, { stdin: first }).cli,
    );
    const x = io(dir, { env: { NEXUS_ADMIN_PASSWORD: second } });
    expect(await runCli(['user:reset-password', '--username', 'admin'], x.cli)).toBe(0);
    expect(x.out()).toContain('Password updated for "admin"');
    const hash = userHash(dir, 'admin')!;
    expect(await verifyPassword(hash, second)).toBe(true);
    expect(await verifyPassword(hash, first)).toBe(false);
    const missing = io(dir, { env: { NEXUS_ADMIN_PASSWORD: second } });
    expect(await runCli(['user:reset-password', '--username', 'ghost'], missing.cli)).toBe(1);
    expect(missing.err()).toContain('No user named "ghost"');
  });

  it('[NFR-SEC-02] user:reset-password voids the account’s outstanding links', async () => {
    const dir = tmpDir();
    const env = { NEXUS_ADMIN_PASSWORD: newPassword() };
    await runCli(['user:create', '--username', 'admin'], io(dir, { env }).cli);
    const open = () => openDatabase(databaseFile(dir));
    let db = open();
    const userId = createSqliteRepositories(db).users.findByUsername('admin')!.id;
    createSqliteRepositories(db).accountTokens.replace({
      tokenHash: 'h'.repeat(64),
      userId,
      kind: 'reset',
      createdAt: '2026-12-28T00:00:00.000Z',
      expiresAt: '2036-01-01T00:00:00.000Z',
      delivery: 'manual',
    });
    db.close();
    expect(await runCli(['user:reset-password', '--username', 'admin'], io(dir, { env }).cli)).toBe(
      0,
    );
    db = open();
    expect(createSqliteRepositories(db).accountTokens.findForUser(userId, 'reset')).toBeUndefined();
    db.close();
  });

  it('[NFR-SEC-02] hub:code prints a one-use code once and stores only its MAC', async () => {
    const dir = tmpDir();
    const x = io(dir);
    expect(await runCli(['hub:code'], x.cli)).toBe(0);
    const code = /([0-9A-Z]{5}-[0-9A-Z]{5})/.exec(x.out())![1]!;
    expect(x.err()).not.toContain(code);
    const db = openDatabase(databaseFile(dir));
    const rows = createSqliteRepositories(db).accessCodes.listUsable(
      'hub',
      new Date().toISOString(),
    );
    db.close();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ maxUses: 1, uses: 0 });
    expect(JSON.stringify(rows)).not.toContain(code.replace('-', ''));
    expect((fs.statSync(path.join(dir, 'secret.key')).mode & 0o777).toString(8)).toBe('600');
  });

  it('prompts twice without echo on a terminal and rejects a mismatch', async () => {
    const pw = newPassword();
    const tty = (answers: string[]) => {
      const stdin = Object.assign(new PassThrough(), {
        isTTY: true,
        setRawMode: () => undefined,
      });
      // Feed each answer once the prompt has attached its listener.
      const feed = [...answers];
      stdin.on('newListener', (event) => {
        if (event === 'data') setImmediate(() => stdin.write(feed.shift() ?? '\r'));
      });
      return stdin;
    };
    const dir = tmpDir();
    const ok = io(dir);
    ok.cli.stdin = tty([`${pw}x\u007f\r`, `${pw}\r`]);
    expect(await runCli(['user:create', '--username', 'admin'], ok.cli)).toBe(0);
    expect(ok.out()).toContain('Password: ');
    expect(ok.out()).not.toContain(pw);
    expect(await verifyPassword(userHash(dir, 'admin')!, pw)).toBe(true);

    const bad = io(dir);
    bad.cli.stdin = tty([`${pw}\r`, `${pw}-other\r`]);
    expect(await runCli(['user:reset-password', '--username', 'admin'], bad.cli)).toBe(1);
    expect(bad.err()).toContain('Passwords do not match');

    const abort = io(dir);
    abort.cli.stdin = tty(['\u0003']);
    expect(await runCli(['user:reset-password', '--username', 'admin'], abort.cli)).toBe(130);
  });

  it('usage errors exit non-zero with a clear message', async () => {
    const dir = tmpDir();
    const noPw = io(dir);
    expect(await runCli(['user:create', '--username', 'admin'], noPw.cli)).toBe(1);
    expect(noPw.err()).toMatch(/No password given/);
    const noUser = io(dir);
    expect(await runCli(['user:create'], noUser.cli)).toBe(2);
    expect(noUser.err()).toContain('--username is required');
    const unknown = io(dir);
    expect(await runCli(['user:delete'], unknown.cli)).toBe(2);
    expect(unknown.err()).toContain('Unknown command: user:delete');
    const badFlag = io(dir);
    expect(await runCli(['db:migrate', '--force'], badFlag.cli)).toBe(2);
    const extra = io(dir);
    expect(await runCli(['db:migrate', 'now'], extra.cli)).toBe(2);
    const none = io(dir);
    expect(await runCli([], none.cli)).toBe(2);
    const help = io(dir);
    expect(await runCli(['--help'], help.cli)).toBe(0);
    expect(help.out()).toContain('user:create --username <name>');
    expect(fs.readdirSync(dir)).toEqual([]); // nothing was created by failed commands
  });

  it('[NFR-REL-03] db:migrate creates the database', async () => {
    const dir = tmpDir();
    const x = io(dir);
    expect(await runCli(['db:migrate'], x.cli)).toBe(0);
    expect(x.out()).toContain('Database is up to date');
    expect(fs.existsSync(databaseFile(dir))).toBe(true);
  });

  it('the entry point runs as a process and sets the exit code', () => {
    const dir = tmpDir();
    const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const tsx = path.resolve(backend, '..', 'node_modules', '.bin', 'tsx');
    const run = (args: string[], input?: string) =>
      spawnSync(tsx, ['--conditions=source', 'src/cli/index.ts', ...args], {
        cwd: backend,
        input,
        encoding: 'utf8',
        env: { ...process.env, NEXUS_DATA_DIR: dir, NEXUS_ADMIN_PASSWORD: '' },
        timeout: 60_000,
      });
    const ok = run(['user:create', '--username', 'admin', '--password-stdin'], newPassword());
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('Created admin user "admin"');
    const bad = run(['nope']);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('Unknown command: nope');
  }, 60_000);
});

describe('nexus CLI and networks (contract 2.2.0)', () => {
  it('[ADR-0015] user:create makes the account an admin of Home, recreating a deleted Home', async () => {
    const dir = tmpDir();
    const create = async (name: string) => {
      const x = io(dir, { env: { NEXUS_ADMIN_PASSWORD: newPassword() } });
      expect(await runCli(['user:create', '--username', name], x.cli)).toBe(0);
    };
    const homeOf = (name: string) => {
      const h = openDatabase(databaseFile(dir));
      try {
        const r = createSqliteRepositories(h);
        const id = r.users.findByUsername(name)!.id;
        return { member: r.networks.member(HOME_NETWORK_ID, id), repos: r.networks.list() };
      } finally {
        h.close();
      }
    };
    await create('first');
    expect(homeOf('first').member).toMatchObject({ role: 'admin', status: 'active' });

    const h = openDatabase(databaseFile(dir));
    createSqliteRepositories(h).networks.delete(HOME_NETWORK_ID);
    h.close();
    await create('second');
    expect(homeOf('second').member).toMatchObject({ role: 'admin', status: 'active' });
    expect(homeOf('second').repos.map((n) => n.name)).toEqual(['Home']);
  });

  it('[NFR-SEC-01] F-2: only the first account makes Home share by default; F-3: capitals do not make a new name', async () => {
    const dir = tmpDir();
    const create = (name: string) =>
      runCli(
        ['user:create', '--username', name],
        io(dir, { env: { NEXUS_ADMIN_PASSWORD: newPassword() } }).cli,
      );
    const withRepos = <T>(fn: (r: ReturnType<typeof createSqliteRepositories>) => T): T => {
      const h = openDatabase(databaseFile(dir));
      try {
        return fn(createSqliteRepositories(h));
      } finally {
        h.close();
      }
    };
    const at = '2026-12-01T00:00:00.000Z';
    const group = (id: string, name: string) => ({
      id,
      name,
      deviceIds: [],
      networkId: HOME_NETWORK_ID,
      at,
    });
    expect(await create('first')).toBe(0);
    withRepos((r) => {
      r.groups.create(group('grp_01JF8Z3W5Q9V2K7M4N6P8R0001', 'Kitchen'));
      const [everyone, ...rest] = r.userGroups.list();
      expect(rest).toEqual([]);
      expect(everyone).toMatchObject({
        name: 'Everyone',
        deviceGroupIds: ['grp_01JF8Z3W5Q9V2K7M4N6P8R0001'],
        userIds: [r.users.findByUsername('first')!.id],
      });
      // As on a hub upgraded from before networks: nothing automatic, nothing granted.
      r.userGroups.delete(everyone!.id);
      r.userGroups.create({
        id: everyone!.id,
        name: 'Everyone',
        userIds: [],
        deviceGroupIds: [],
        networkId: HOME_NETWORK_ID,
        at,
      });
    });
    expect(await create('second')).toBe(0);
    withRepos((r) => {
      r.groups.create(group('grp_01JF8Z3W5Q9V2K7M4N6P8R0002', 'Garage'));
      expect(r.userGroups.list()).toMatchObject([{ userIds: [], deviceGroupIds: [] }]);
    });
    expect(await create('First')).toBe(1);
  });
});
