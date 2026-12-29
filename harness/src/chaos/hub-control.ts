/**
 * Restart hook for Playwright specs (TST-001; WEB-006 could not restart the G8 hub from a spec).
 *
 * Playwright's globalSetup owns the hub process, but specs run in worker processes. So
 * `src/e2e-setup.ts` also starts this small control server on loopback and passes its URL and a
 * per-run token to the workers through the environment:
 *   NEXUS_E2E_CONTROL_URL, NEXUS_E2E_CONTROL_TOKEN.
 * A spec calls `controlHub('stop' | 'start' | 'restart' | 'kill')`; the hub comes back on the SAME
 * port and data dir (sessions, devices and history survive; the bootId changes).
 *
 *   POST /stop     SIGTERM (clean shutdown: server:status shutting_down, close 1001)
 *   POST /kill     SIGKILL by PID (a crash: no shutdown message)
 *   POST /start    start it again (after stop/kill), waits for /health
 *   POST /restart  stop + start
 *   GET  /status   { running, starts, pid }
 * Every request needs `x-nexus-control: <token>`. Operations run one at a time.
 */
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { HubProcess } from '../server.js';

export const CONTROL_URL_ENV = 'NEXUS_E2E_CONTROL_URL';
export const CONTROL_TOKEN_ENV = 'NEXUS_E2E_CONTROL_TOKEN';
const HEADER = 'x-nexus-control';

export type HubAction = 'stop' | 'kill' | 'start' | 'restart';
export interface HubStatus {
  running: boolean;
  starts: number;
  pid: number | null;
}

export interface HubControl {
  url: string;
  token: string;
  close(): Promise<void>;
}

/** Starts the control server for `hub` on 127.0.0.1 (free port). */
export async function startHubControl(hub: HubProcess): Promise<HubControl> {
  const token = randomBytes(18).toString('base64url');
  const expected = Buffer.from(token);
  let queue: Promise<unknown> = Promise.resolve();
  const status = (): HubStatus => ({
    running: hub.running(),
    starts: hub.starts(),
    pid: hub.pid() ?? null,
  });
  const actions: Record<HubAction, () => Promise<unknown>> = {
    stop: () => hub.stop(),
    kill: () => hub.kill('SIGKILL'),
    start: () => (hub.running() ? Promise.resolve() : hub.restart()),
    restart: () => hub.restart(),
  };

  const server = http.createServer((req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const given = Buffer.from(String(req.headers[HEADER] ?? ''));
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return send(403, { error: 'bad control token' });
    const action = (req.url ?? '').replace(/^\//, '');
    if (req.method === 'GET' && action === 'status') return send(200, status());
    if (req.method !== 'POST' || !(action in actions)) return send(404, { error: 'unknown' });
    const run = queue.then(() => actions[action as HubAction]());
    queue = run.catch(() => undefined);
    run.then(
      () => send(200, status()),
      (e: unknown) => send(500, { error: e instanceof Error ? e.message : String(e) }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** From a Playwright spec (or any process with the env): act on the G8 hub and wait for it. */
export async function controlHub(
  action: HubAction | 'status',
  env: NodeJS.ProcessEnv = process.env,
): Promise<HubStatus> {
  const url = env[CONTROL_URL_ENV];
  const token = env[CONTROL_TOKEN_ENV];
  if (!url || !token)
    throw new Error(
      `${CONTROL_URL_ENV} is not set: run the specs through harness/playwright.config.ts`,
    );
  const res = await fetch(`${url}/${action}`, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: { [HEADER]: token },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json()) as HubStatus & { error?: string };
  if (!res.ok) throw new Error(`hub control ${action}: ${res.status} ${body.error ?? ''}`);
  return body;
}
