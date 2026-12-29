/**
 * Starts the production hub for a load run (TST-002): `node backend/dist/index.js` on a free
 * loopback port, temp data dir, generated bootstrap admin, the network guard and the in-hub probe
 * (hub-probe.ts) preloaded, with an IPC channel for the probe.
 *
 * Why not harness/src/server.ts startHub: the load run needs the hub's PID and an IPC channel
 * (memory, CPU and event-loop lag measured inside the hub), and server.ts is TST-001's to extend
 * this wave. The start/health/stop rules are the same: free port, temp data dir, stop only this
 * child by its PID (SIGTERM, then SIGKILL after a grace period).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freePort } from '../ports.js';
import { HUB_ENTRY, NET_GUARD_MODULE, waitForHealth } from '../server.js';

export const HUB_PROBE_MODULE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'hub-probe.ts',
);

const PROBE = 'nexus-load-probe';
const NET_GUARD_MARKER = 'NET-GUARD VIOLATION';
/** Keep only the last bytes of hub output: a load run logs every request. */
const LOG_KEEP_BYTES = 256 * 1024;

export interface HubSample {
  uptimeS: number;
  gcRan: boolean;
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
  arrayBuffersBytes: number;
  cpuUserUs: number;
  cpuSystemUs: number;
  eventLoopLagMs: {
    count: number;
    min: number;
    mean: number;
    p50: number;
    p95: number;
    p99: number;
    max: number;
  };
}

export interface LoadHub {
  url: string;
  port: number;
  pid: number;
  dataDir: string;
  /** Reads memory/CPU/event-loop figures inside the hub. */
  sample(opts?: { gc?: boolean; resetLag?: boolean; timeoutMs?: number }): Promise<HubSample>;
  /** The last `lines` lines the hub wrote (stdout + stderr). */
  logTail(lines?: number): string;
  /** NET-GUARD VIOLATION lines (non-loopback access attempted by the hub). */
  netViolations(): string[];
  /** True while the process is running. */
  alive(): boolean;
  /** SIGTERM to this child's PID, SIGKILL after `graceMs`; removes the temp data dir. */
  dispose(graceMs?: number): Promise<{ code: number | null; signal: string | null }>;
}

export async function startLoadHub(opts: {
  bootstrap: { username: string; password: string };
  seed: number;
  env?: Record<string, string>;
  healthTimeoutMs?: number;
  /** The name in the hub's URL. The online hub answers health to `localhost`, not to an address. */
  urlHost?: string;
}): Promise<LoadHub> {
  if (!fs.existsSync(HUB_ENTRY))
    throw new Error(`backend not built: ${HUB_ENTRY} missing (run pnpm build)`);
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-load-'));
  const url = `http://${opts.urlHost ?? '127.0.0.1'}:${port}`;
  const env: Record<string, string> = {
    NEXUS_PORT: String(port),
    NEXUS_HOST: '127.0.0.1',
    NEXUS_LAN: '0',
    NEXUS_DATA_DIR: dataDir,
    NEXUS_BOOTSTRAP_USER: opts.bootstrap.username,
    NEXUS_BOOTSTRAP_PASSWORD: opts.bootstrap.password,
    NEXUS_SIM_SEED: String(opts.seed),
    NEXUS_NET_GUARD: '1',
    ...opts.env,
  };
  const child: ChildProcess = spawn(
    process.execPath,
    [
      '--expose-gc',
      '--import',
      pathToFileURL(NET_GUARD_MODULE).href,
      '--import',
      pathToFileURL(HUB_PROBE_MODULE).href,
      HUB_ENTRY,
    ],
    { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] },
  );
  const pid = child.pid;
  if (pid === undefined) throw new Error('hub process did not start (no pid)');
  const killOnExit = () => child.kill('SIGKILL');
  process.once('exit', killOnExit);

  let out = '';
  const keep = (d: Buffer | string) => {
    out += String(d);
    if (out.length > LOG_KEEP_BYTES * 2) out = out.slice(-LOG_KEEP_BYTES);
  };
  child.stdout?.on('data', keep);
  child.stderr?.on('data', keep);
  const violations: string[] = [];
  child.stderr?.on('data', (d: Buffer) => {
    for (const l of String(d).split('\n')) if (l.startsWith(NET_GUARD_MARKER)) violations.push(l);
  });

  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  );
  const alive = () => child.exitCode === null && child.signalCode === null;

  const pending = new Map<number, (s: HubSample) => void>();
  let nextId = 1;
  child.on('message', (raw: unknown) => {
    const m = raw as { type?: string; id?: number; sample?: HubSample };
    if (m?.type !== PROBE || typeof m.id !== 'number' || !m.sample) return;
    pending.get(m.id)?.(m.sample);
    pending.delete(m.id);
  });
  // The IPC channel must not keep the harness alive either.
  child.channel?.unref();

  const logTail = (lines = 40) => out.trimEnd().split('\n').slice(-lines).join('\n');

  const dispose = async (graceMs = 5000) => {
    if (alive()) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), graceMs);
      timer.unref();
      const res = await exited;
      clearTimeout(timer);
      process.removeListener('exit', killOnExit);
      fs.rmSync(dataDir, { recursive: true, force: true });
      return res;
    }
    process.removeListener('exit', killOnExit);
    fs.rmSync(dataDir, { recursive: true, force: true });
    return exited;
  };

  try {
    await waitForHealth(url, opts.healthTimeoutMs ?? 15_000, () =>
      alive() ? undefined : `hub exited before it was healthy (code ${child.exitCode})`,
    );
  } catch (e) {
    await dispose();
    throw new Error(`${(e as Error).message}\n--- hub output ---\n${logTail(40)}`, { cause: e });
  }

  return {
    url,
    port,
    pid,
    dataDir,
    sample: ({ gc = false, resetLag = false, timeoutMs = 5000 } = {}) =>
      new Promise<HubSample>((resolve, reject) => {
        if (!alive()) return reject(new Error('hub is not running'));
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`hub probe: no answer within ${timeoutMs} ms`));
        }, timeoutMs);
        pending.set(id, (s) => {
          clearTimeout(timer);
          resolve(s);
        });
        child.send({ type: PROBE, id, gc, resetLag });
      }),
    logTail,
    netViolations: () => [...violations],
    alive,
    dispose,
  };
}
