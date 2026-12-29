/**
 * TST-003 black-box hub for the security suites: the production build (`node backend/dist/index.js`)
 * on a free loopback port (harness startHub), with
 *  - a fresh bootstrap admin and random password,
 *  - a fake built dashboard (makeWebRoot) whose parent is the hub's data dir, so a traversal that
 *    works would reach the SQLite database or a secret file,
 *  - an empty env file (NEXUS_ENV_FILE), so a developer's `.env` cannot change what is tested,
 *  - the network guard preloaded (no non-loopback connection may happen).
 *
 * `ensureHubBuilt()` builds contracts + backend when `backend/dist` is missing (scoped verify runs
 * do not build the backend before the harness tests).
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_PREFIX, LoginResponse, SESSION_COOKIE } from '@nexus/contracts';
import { freePort } from '../ports.js';
import { HUB_ENTRY, startHub, waitForHealth, type HubProcess } from '../server.js';
import { makeWebRoot, type WebRoot } from './static.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CONTRACTS_ENTRY = path.join(ROOT, 'contracts', 'dist', 'index.js');

/** One lock per checkout (worktrees build their own dist). */
const BUILD_LOCK = path.join(
  os.tmpdir(),
  `nexus-tst003-build-${createHash('sha1').update(ROOT).digest('hex').slice(0, 10)}.lock`,
);
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Builds the packages the production hub needs, if they are not built yet. Test files run in
 * parallel workers, so the build is serialised with a lock directory (mkdir is atomic); a lock
 * older than the build timeout is treated as stale.
 */
export function ensureHubBuilt(): void {
  const missing = () => [CONTRACTS_ENTRY, HUB_ENTRY].some((f) => !fs.existsSync(f));
  const deadline = performance.now() + 240_000;
  for (;;) {
    const lock = fs.statSync(BUILD_LOCK, { throwIfNoEntry: false });
    if (lock && Date.now() - lock.mtimeMs > 200_000)
      fs.rmSync(BUILD_LOCK, { recursive: true, force: true });
    else if (lock) {
      // Another worker is building: wait for it (its half-written dist must not be used).
      if (performance.now() > deadline) throw new Error('timed out waiting for the hub build');
      sleepSync(250);
      continue;
    }
    if (!missing()) return;
    try {
      fs.mkdirSync(BUILD_LOCK);
      break;
    } catch {
      /* lost the race: wait for the winner */
    }
  }
  try {
    for (const [pkg, entry] of [
      ['@nexus/contracts', CONTRACTS_ENTRY],
      ['@nexus/backend', HUB_ENTRY],
    ] as const)
      if (!fs.existsSync(entry))
        execFileSync('pnpm', ['--filter', pkg, 'build'], {
          cwd: ROOT,
          stdio: 'pipe',
          timeout: 180_000,
        });
  } finally {
    fs.rmSync(BUILD_LOCK, { recursive: true, force: true });
  }
}

export const USERNAME = 'admin';

export interface SecurityHub {
  hub: HubProcess;
  url: string;
  host: string;
  port: number;
  password: string;
  /** The hub's data folder (the `file` mail transport writes to its `outbox`). */
  dataDir: string;
  web: WebRoot;
  /** Logs in (android: the token; web: the cookie value). */
  login(clientType: 'web' | 'android'): Promise<string>;
  /** GET with a Bearer token; throws unless 200. */
  get(token: string, path: string): Promise<unknown>;
  /**
   * Resolves once every request sent so far is in the captured log: sends a marker request and
   * waits for its log line (the child's stdout arrives asynchronously).
   */
  flushLogs(): Promise<void>;
  dispose(): Promise<void>;
}

/** An empty env file, so neither the repo's nor the owner's .env leaks into a test hub. */
function emptyEnvFile(dir: string): string {
  const f = path.join(dir, 'empty.env');
  fs.writeFileSync(f, '');
  return f;
}

export async function startSecurityHub(env: Record<string, string> = {}): Promise<SecurityHub> {
  ensureHubBuilt();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sec-hub-'));
  const password = randomBytes(15).toString('base64url');
  const web = makeWebRoot(dataDir, `TOPSECRET-${randomBytes(8).toString('hex')}`);
  const hub = await startHub({
    bootstrap: { username: USERNAME, password },
    seed: 3,
    dataDir,
    netGuard: true,
    env: {
      NEXUS_WEB_DIST: web.dist,
      NEXUS_ENV_FILE: emptyEnvFile(dataDir),
      NEXUS_LOG_LEVEL: 'info',
      ...env,
    },
  });
  const url = hub.url;
  const u = new URL(url);
  return {
    hub,
    url,
    host: u.host,
    port: Number(u.port),
    password,
    dataDir,
    web,
    login: async (clientType) => {
      const res = await fetch(`${url}${API_PREFIX}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: USERNAME, password, clientType }),
      });
      if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`);
      if (clientType === 'android') return LoginResponse.parse(await res.json()).token!;
      const c = res.headers.getSetCookie().find((x) => x.startsWith(`${SESSION_COOKIE}=`));
      if (!c) throw new Error('no session cookie');
      return c.split(';')[0]!.slice(SESSION_COOKIE.length + 1);
    },
    get: async (token, p) => {
      const res = await fetch(`${url}${API_PREFIX}${p}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.status !== 200) throw new Error(`GET ${p} -> ${res.status}`);
      return res.json();
    },
    flushLogs: async () => {
      const marker = `flush-${randomBytes(6).toString('hex')}`;
      // In the path, not the query: query strings are never logged (TST-003-F10). An unknown API
      // path answers a JSON 404 and is logged like any request.
      await (await fetch(`${url}${API_PREFIX}/${marker}`)).text();
      const deadline = performance.now() + 10_000;
      // The "request completed" line comes after "incoming request"; wait for both.
      while (
        (hub.logs().match(new RegExp(marker, 'g')) ?? []).length < 1 ||
        !completedAfter(hub.logs(), marker)
      ) {
        if (performance.now() > deadline) throw new Error('hub log did not catch up');
        await new Promise((r) => setTimeout(r, 20));
      }
    },
    dispose: async () => {
      await hub.dispose();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** True when a "request completed" line follows the line that mentions `marker`. */
function completedAfter(logs: string, marker: string): boolean {
  const i = logs.indexOf(marker);
  const m = /"reqId":"([^"]+)"/.exec(
    logs.slice(logs.lastIndexOf('\n', i) + 1, logs.indexOf('\n', i)),
  );
  return m ? logs.slice(i).includes(`"reqId":"${m[1]}","res"`) : false;
}

export interface DefaultHub {
  pid: number;
  port: number;
  logs(): string;
  stop(): Promise<void>;
}

/**
 * Starts the production hub with the default network settings: no NEXUS_HOST, no NEXUS_LAN, and
 * no NEXUS_* variable from the caller's environment. Only the port (never 3000), the data dir, the
 * env file and the bootstrap admin are set. Used to check the real default bind address.
 */
export async function startDefaultHub(): Promise<DefaultHub> {
  ensureHubBuilt();
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sec-default-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (!k.startsWith('NEXUS_') && v !== undefined) env[k] = v;
  Object.assign(env, {
    NEXUS_PORT: String(port),
    NEXUS_DATA_DIR: dataDir,
    NEXUS_ENV_FILE: emptyEnvFile(dataDir),
    NEXUS_BOOTSTRAP_USER: USERNAME,
    NEXUS_BOOTSTRAP_PASSWORD: randomBytes(15).toString('base64url'),
  });
  let out = '';
  const child = spawn(process.execPath, [HUB_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const killOnExit = () => child.kill('SIGKILL');
  process.once('exit', killOnExit);
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null)
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.kill('SIGTERM'); // our own child, by PID (AGENT_GUIDELINES: Processes)
        setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
      });
    process.removeListener('exit', killOnExit);
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
  try {
    await waitForHealth(`http://127.0.0.1:${port}`, 15_000, () =>
      child.exitCode !== null ? `hub exited (${child.exitCode}): ${out.slice(-500)}` : undefined,
    );
  } catch (e) {
    await stop();
    throw e;
  }
  return { pid: child.pid!, port, logs: () => out, stop };
}

/**
 * Addresses a process listens on, from `lsof` (macOS/Linux). Undefined when lsof is unavailable,
 * so callers can fall back to the hub's own "Server listening at" log lines.
 */
export function listeningAddresses(pid: number): string[] | undefined {
  let text: string;
  try {
    text = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN'], {
      encoding: 'utf8',
      timeout: 10_000,
    });
  } catch {
    return undefined;
  }
  // NAME column: "127.0.0.1:52345 (LISTEN)" or "*:52345 (LISTEN)" or "[::1]:52345 (LISTEN)".
  return [...text.matchAll(/\s(\S+):(\d+) \(LISTEN\)/g)].map((m) => m[1]!);
}

/** Hosts from the hub's pino "Server listening at http://host:port" lines. */
export function loggedListenHosts(logs: string): string[] {
  return [...logs.matchAll(/Server listening at https?:\/\/([^"\s]+):\d+/g)].map((m) =>
    m[1]!.replace(/^\[|\]$/g, ''),
  );
}
