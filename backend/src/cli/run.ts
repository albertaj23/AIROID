/**
 * Nexus admin CLI (BE-002, ADR-0003). The first admin can also be made in the dashboard (ADR-0008);
 * this CLI works on the machine that runs the hub.
 *
 *   pnpm nexus user:create --username admin            (password: hidden prompt)
 *   printf '%s' "$PW" | pnpm nexus user:create --username admin --password-stdin
 *   NEXUS_ADMIN_PASSWORD=… pnpm nexus user:reset-password --username admin
 *   pnpm nexus hub:code                                (a one-use code to create a network)
 *   pnpm nexus db:migrate
 */
import { parseArgs } from 'node:util';
import { systemClock } from '../core/clock.js';
import { silentLogger } from '../core/logger.js';
import { createMasterKey } from '../core/secretKey.js';
import { isNexusError } from '../core/errors.js';
import { ulidIdGen } from '../core/ids.js';
import { databaseFile, openDatabase } from '../database/connection.js';
import { createSqliteRepositories } from '../database/repositories/index.js';
import { createMailer, mailSettings, passwordChangedMail } from '../modules/mail/index.js';
import { createAccessCodes } from '../modules/tenancy/codes.js';
import { joinHome } from '../modules/tenancy/home.js';
import {
  hashPassword,
  passwordProblem,
  setPassword,
  type PasswordOwner,
} from '../modules/auth/index.js';
import { usernameTaken } from '../modules/auth/usernames.js';
import { loadConfig } from '../server/config.js';
import { CliError, readPassword, type PasswordInput } from './password.js';

export interface CliIo extends PasswordInput {
  stderr: { write(s: string): unknown };
}

export const USAGE = `Usage: nexus <command> [options]

Commands:
  user:create --username <name>          Create an admin user
  user:reset-password --username <name>  Set a new password for a user
  hub:code                               Print a code that lets one account create a network
  db:migrate                             Create or upgrade the database

Password (user commands), first match wins:
  --password-stdin                       Read the password from standard input
  NEXUS_ADMIN_PASSWORD                   Environment variable
  (terminal)                             Hidden prompt, asked twice

The database lives in NEXUS_DATA_DIR (default: data/ at the repository root).
`;

function username(values: { username?: string | undefined }): string {
  const u = values.username?.trim();
  if (!u) throw new CliError('--username is required', 2);
  if (u.length > 64) throw new CliError('Username must be at most 64 characters', 2);
  return u;
}

function checkPassword(password: string, owner: PasswordOwner): void {
  const problem = passwordProblem(password, owner);
  if (problem) throw new CliError(problem);
}

/** The "password was changed" mail, if the hub can send it. One try; a failure changes nothing. */
async function notifyPasswordChanged(
  io: CliIo,
  dataDir: string,
  user: { username: string; email?: string },
): Promise<void> {
  if (!user.email) return;
  try {
    const mailer = createMailer(mailSettings(io.env), {
      dataDir,
      log: silentLogger,
      clock: systemClock,
      retryDelaysMs: [],
    });
    if (mailer.transport === 'none') return;
    const hubUrl =
      io.env.NEXUS_PUBLIC_URL?.trim().replace(/\/+$/, '') ||
      `http://localhost:${loadConfig(io.env).port}`;
    let sent = false;
    mailer.send(
      passwordChangedMail({ to: user.email, name: user.username, hubUrl }),
      (ok) => (sent = ok),
    );
    await mailer.idle();
    mailer.close();
    if (!sent) io.stderr.write('The notice email could not be sent\n');
  } catch (err) {
    io.stderr.write(`The notice email could not be sent: ${(err as Error).message}\n`);
  }
}

/** Runs one CLI command. Returns the process exit code; never calls process.exit. */
export async function runCli(argv: string[], io: CliIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        username: { type: 'string' },
        'password-stdin': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    io.stderr.write(`${(err as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    (values.help ? io.stdout : io.stderr).write(USAGE);
    return values.help ? 0 : 2;
  }
  if (rest.length) {
    io.stderr.write(`Unexpected argument: ${rest[0]}\n\n${USAGE}`);
    return 2;
  }
  if (!['user:create', 'user:reset-password', 'hub:code', 'db:migrate'].includes(command)) {
    io.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
    return 2;
  }

  let handle: ReturnType<typeof openDatabase> | undefined;
  try {
    // Validate input before touching the database, so a typo never creates an empty data dir.
    const userCommand = command.startsWith('user:');
    const name = userCommand ? username(values) : '';
    const password = userCommand ? await readPassword(io, values['password-stdin'] === true) : '';
    if (userCommand) checkPassword(password, { username: name });
    const config = loadConfig(io.env);
    handle = openDatabase(databaseFile(config.dataDir));
    if (handle.backup)
      io.stderr.write(`Copied the database before upgrading it: ${handle.backup}\n`);
    const repos = createSqliteRepositories(handle);

    if (command === 'db:migrate') {
      io.stdout.write(`Database is up to date: ${handle.file}\n`);
      return 0;
    }
    if (command === 'hub:code') {
      const master = createMasterKey({
        ...(io.env.NEXUS_SECRET_KEY ? { envValue: io.env.NEXUS_SECRET_KEY } : {}),
        dataDir: config.dataDir,
        log: silentLogger,
      });
      const codes = createAccessCodes({
        repos,
        master,
        clock: systemClock,
        ids: ulidIdGen(systemClock),
      });
      const { record, code } = codes.issueHub();
      io.stdout.write(
        `Hub code: ${code}\nIt lets one account create one network, until ${record.expiresAt}. It is not shown again.\n`,
      );
      return 0;
    }
    if (command === 'user:create') {
      const ids = ulidIdGen(systemClock);
      const passwordHash = await hashPassword(password);
      const user = repos.transaction(() => {
        if (usernameTaken(repos.users, name))
          throw new CliError('a user with that name already exists');
        const created = repos.users.create({
          id: ids.next('user'),
          username: name,
          passwordHash,
          at: systemClock.nowIso(),
        });
        joinHome({ repos, ids, clock: systemClock }, created.id);
        return created;
      });
      io.stdout.write(`Created admin user "${user.username}" (${user.id})\n`);
      return 0;
    }
    const user = repos.users.findByUsername(name);
    if (!user) throw new CliError(`No user named "${name}"`);
    checkPassword(password, { username: user.username, email: user.email });
    const passwordHash = await hashPassword(password);
    repos.transaction(() => setPassword(repos, user.id, passwordHash));
    const signedOut = repos.sessions.revokeAllForUser(user.id, systemClock.nowIso());
    io.stdout.write(
      `Password updated for "${user.username}"; ${signedOut} session(s) signed out\n`,
    );
    await notifyPasswordChanged(io, config.dataDir, user);
    return 0;
  } catch (err) {
    if (err instanceof CliError) {
      io.stderr.write(`Error: ${err.message}\n`);
      return err.exitCode;
    }
    if (isNexusError(err) && err.code === 'CONFLICT') {
      io.stderr.write(`Error: a user with that name already exists\n`);
      return 1;
    }
    io.stderr.write(`Error: ${(err as Error).message ?? String(err)}\n`);
    return 1;
  } finally {
    handle?.close();
  }
}
