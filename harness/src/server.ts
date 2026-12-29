import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freePort } from './ports.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Path of the production entry point the harness runs. */
export const HUB_ENTRY = path.join(root, 'backend', 'dist', 'index.js');

/** The network guard, preloaded into the hub with `node --import` when `netGuard` is on. */
export const NET_GUARD_MODULE = path.join(root, 'harness', 'src', 'net-guard.ts');
/** Same value as NET_GUARD_MARKER in net-guard.ts (kept here so this file does not load the guard). */
const NET_GUARD_MARKER = 'NET-GUARD VIOLATION';

export interface HubOptions {
  /** First admin, created by the hub on start (NEXUS_BOOTSTRAP_USER / _PASSWORD). */
  bootstrap?: { username: string; password: string };
  /** Simulator RNG seed (NEXUS_SIM_SEED), for deterministic simulated devices. */
  seed?: number;
  /** Any other NEXUS_* settings; they override the defaults above. */
  env?: Record<string, string>;
  /** Reuse a data dir instead of a fresh temp one. */
  dataDir?: string;
  /** How long to wait for /health after (re)start. Default 15 s. */
  healthTimeoutMs?: number;
  /**
   * Preload the network guard into the hub process (AC10): any non-loopback connection attempt
   * fails and prints a `NET-GUARD VIOLATION` line; see `HubProcess.netViolations()`.
   */
  netGuard?: boolean;
}

export interface HubProcess {
  url: string;
  port: number;
  dataDir: string;
  /** The env the hub process was started with (NEXUS_* only). */
  env: Record<string, string>;
  /** Number of starts so far (1 after startHub, +1 per restart). */
  starts(): number;
  stop(): Promise<void>;
  /** Stops the process and starts it again on the same port and data dir. */
  restart(): Promise<void>;
  /** Stops the process and removes a temp data dir created by startHub. */
  dispose(): Promise<void>;
  /** Everything the process wrote to stdout/stderr, across restarts. */
  logs(): string;
  /** The last `lines` lines of the logs, made readable (prettyLogs). */
  logTail(lines?: number): string;
  /** Lines the network guard printed in the hub process (empty without `netGuard`). */
  netViolations(): string[];
  /** PID of the current hub process (TST-001), undefined before the first start. */
  pid(): number | undefined;
  /** True while the current hub process has not exited (TST-001). */
  running(): boolean;
  /**
   * Sends `signal` to the current hub process by its PID and resolves when it has exited
   * (TST-001 chaos: `kill('SIGKILL')` is a crash; `restart()` then starts it again on the same
   * port and data dir). Resolves at once if it already exited.
   */
  kill(signal?: NodeJS.Signals): Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function buildEnv(opts: HubOptions): Record<string, string> {
  const env: Record<string, string> = {};
  if (opts.bootstrap) {
    env.NEXUS_BOOTSTRAP_USER = opts.bootstrap.username;
    env.NEXUS_BOOTSTRAP_PASSWORD = opts.bootstrap.password;
  }
  if (opts.seed !== undefined) env.NEXUS_SIM_SEED = String(opts.seed);
  return { ...env, ...opts.env };
}

/**
 * Starts the production build (`node backend/dist/index.js`) on a free loopback port with a temp
 * data dir. Accepts either HubOptions or (legacy) a plain env record.
 */
export async function startHub(
  options: HubOptions | Record<string, string> = {},
): Promise<HubProcess> {
  const opts: HubOptions = isHubOptions(options) ? options : { env: options };
  if (!fs.existsSync(HUB_ENTRY))
    throw new Error(`backend not built: ${HUB_ENTRY} missing (run pnpm build)`);
  const port = await freePort();
  const ownsDataDir = opts.dataDir === undefined;
  const dataDir = opts.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hub-'));
  const url = `http://127.0.0.1:${port}`;
  const hubEnv: Record<string, string> = {
    NEXUS_PORT: String(port),
    NEXUS_HOST: '127.0.0.1',
    NEXUS_LAN: '0',
    NEXUS_DATA_DIR: dataDir,
    ...buildEnv(opts),
  };
  let child: ChildProcess | undefined;
  let out = '';
  let starts = 0;

  // Never leave a hub running if the harness process dies.
  const killOnExit = () => child?.kill('SIGKILL');
  process.once('exit', killOnExit);

  const start = async () => {
    starts++;
    if (starts > 1) out += `\n--- harness: restart #${starts - 1} ---\n`;
    const args = opts.netGuard
      ? ['--import', pathToFileURL(NET_GUARD_MODULE).href, HUB_ENTRY]
      : [HUB_ENTRY];
    const c = spawn(process.execPath, args, {
      env: { ...process.env, ...hubEnv, ...(opts.netGuard ? { NEXUS_NET_GUARD: '1' } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child = c;
    c.stdout?.on('data', (d) => (out += d));
    c.stderr?.on('data', (d) => (out += d));
    await waitForHealth(url, opts.healthTimeoutMs ?? 15_000, () =>
      c.exitCode !== null || c.signalCode !== null
        ? `hub exited before it was healthy (code ${c.exitCode}, signal ${c.signalCode})`
        : undefined,
    );
  };
  const stop = async () => {
    const c = child;
    if (!c || c.exitCode !== null || c.signalCode !== null) return;
    await new Promise<void>((resolve) => {
      c.once('exit', () => resolve());
      c.kill('SIGTERM');
      setTimeout(() => c.kill('SIGKILL'), 5_000).unref();
    });
  };
  const logs = () => out;

  try {
    await start();
  } catch (e) {
    await stop();
    throw new Error(
      `${e instanceof Error ? e.message : String(e)}\n--- hub logs ---\n${prettyLogs(tail(out, 40))}`,
      { cause: e },
    );
  }
  return {
    url,
    port,
    dataDir,
    env: hubEnv,
    starts: () => starts,
    stop,
    restart: async () => {
      await stop();
      await start();
    },
    dispose: async () => {
      await stop();
      process.removeListener('exit', killOnExit);
      if (ownsDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    },
    logs,
    logTail: (lines = 40) => prettyLogs(tail(out, lines)),
    netViolations: () => out.split('\n').filter((l) => l.startsWith(NET_GUARD_MARKER)),
    pid: () => child?.pid,
    running: () => !!child && child.exitCode === null && child.signalCode === null,
    kill: (signal = 'SIGKILL') => {
      const c = child;
      if (!c || c.exitCode !== null || c.signalCode !== null)
        return Promise.resolve({ code: c?.exitCode ?? null, signal: c?.signalCode ?? null });
      return new Promise((resolve) => {
        c.once('exit', (code, sig) => resolve({ code, signal: sig }));
        c.kill(signal);
      });
    },
  };
}

function isHubOptions(o: HubOptions | Record<string, string>): o is HubOptions {
  return ['bootstrap', 'seed', 'env', 'dataDir', 'healthTimeoutMs', 'netGuard'].some((k) => k in o);
}

export function tail(text: string, lines: number): string {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

const LEVELS: Record<number, string> = {
  10: 'TRACE',
  20: 'DEBUG',
  30: 'INFO',
  40: 'WARN',
  50: 'ERROR',
  60: 'FATAL',
};

/**
 * Makes pino JSON log lines readable for failure output:
 * `12:00:01.234 INFO  req-5 POST /api/v1/devices -> 201 (3.1 ms) incoming request`.
 * Lines that are not pino JSON are kept as they are.
 */
export function prettyLogs(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      if (!line.startsWith('{')) return line;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return line;
      }
      const t = typeof o.time === 'number' ? new Date(o.time).toISOString().slice(11, 23) : '';
      const lvl = (LEVELS[o.level as number] ?? String(o.level)).padEnd(5);
      const req = o.req as { method?: string; url?: string } | undefined;
      const res = o.res as { statusCode?: number } | undefined;
      const err = o.err as { message?: string; stack?: string } | undefined;
      const parts = [t, lvl];
      if (o.reqId) parts.push(String(o.reqId));
      if (req) parts.push(`${req.method} ${req.url}`);
      if (res) parts.push(`-> ${res.statusCode}`);
      if (typeof o.responseTime === 'number') parts.push(`(${o.responseTime.toFixed(1)} ms)`);
      parts.push(String(o.msg ?? ''));
      const rest = Object.fromEntries(
        Object.entries(o).filter(
          ([k]) =>
            ![
              'level',
              'time',
              'pid',
              'hostname',
              'reqId',
              'req',
              'res',
              'responseTime',
              'msg',
              'err',
            ].includes(k),
        ),
      );
      if (Object.keys(rest).length) parts.push(JSON.stringify(rest));
      if (err) parts.push(`\n    ${err.stack ?? err.message ?? ''}`);
      return parts.join(' ');
    })
    .join('\n');
}

/** Polls /health until it answers 200. `dead()` returning a message aborts the wait early. */
export async function waitForHealth(
  url: string,
  timeoutMs: number,
  dead: () => string | undefined = () => undefined,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  let last: unknown;
  while (performance.now() < deadline) {
    const why = dead();
    if (why) throw new Error(why);
    try {
      const res = await fetch(`${url}/api/v1/health`);
      if (res.ok) return;
      last = `status ${res.status}`;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`hub at ${url} not healthy after ${timeoutMs} ms: ${String(last)}`);
}
