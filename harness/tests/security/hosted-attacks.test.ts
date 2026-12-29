/**
 * QA-004 (docs/security/WAVE8_THREAT_MODEL.md): the built hub, online, attacked as a stranger who
 * signed up. `it.fails` states what should hold and does not yet: it turns red when the defect is
 * fixed, and is then made an ordinary `it`.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { freePort } from '../../src/ports.js';
import { HUB_ENTRY, NET_GUARD_MODULE } from '../../src/server.js';

const HOST = 'hub.example.test';
const password = () => `pw-${randomBytes(9).toString('base64url')}`;
const code = randomBytes(5).toString('hex');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-qa004-'));
const envFile = path.join(dataDir, 'empty.env');
const args = ['--import', pathToFileURL(NET_GUARD_MODULE).href, HUB_ENTRY];
let port = 0;
let child: ChildProcess;
let ownerToken = '';
let out = '';

const env = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? '',
  NEXUS_ENV_FILE: envFile,
  // The `file` mail transport, so the links can be followed: tests only.
  NEXUS_ENV: 'test',
  NEXUS_MAIL_TRANSPORT: 'file',
  NEXUS_DATA_DIR: dataDir,
  NEXUS_HOSTED: '1',
  NEXUS_PUBLIC_URL: `https://${HOST}`,
  NEXUS_SETUP_CODE: code,
  NEXUS_NET_GUARD: '1',
  ...extra,
});

interface Answer {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
}
let address = 0;
const send = (
  method: string,
  url: string,
  body?: object,
  headers: Record<string, string | string[]> = {},
): Promise<Answer> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: url,
        headers: {
          host: HOST,
          'x-real-ip': `203.0.113.${++address % 250}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += String(d)));
        res.on('end', () =>
          resolve({
            status: res.statusCode!,
            body: text.startsWith('{') ? JSON.parse(text) : undefined,
            text,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
const api = (p: string) => `/api/v1${p}`;

const signUp = (name: string, secret: string, headers?: Record<string, string | string[]>) =>
  send(
    'POST',
    api('/auth/signup'),
    { username: name, password: secret, email: `${name}@example.test`, clientType: 'android' },
    headers,
  );

/** The link of one kind mailed to `to`. */
async function mailed(to: string, kind: 'verify' | 'reset'): Promise<string> {
  const outbox = path.join(dataDir, 'outbox');
  return vi.waitFor(
    () => {
      for (const f of fs.readdirSync(outbox)) {
        const raw = fs
          .readFileSync(path.join(outbox, f), 'utf8')
          .replace(/=\r?\n/g, '')
          .replace(/=3D/g, '=');
        const token = new RegExp(`/${kind}/([A-Za-z0-9_-]{43})`).exec(raw)?.[1];
        if (token && raw.includes(`To: ${to}`)) return token;
      }
      throw new Error(`no ${kind} mail for ${to}`);
    },
    { timeout: 10_000, interval: 50 },
  );
}

beforeAll(async () => {
  fs.writeFileSync(envFile, '');
  port = await freePort();
  child = spawn(process.execPath, args, {
    env: env({ PORT: String(port) }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.on('data', (d) => (out += String(d)));
  child.stderr!.on('data', (d) => (out += String(d)));
  await vi.waitFor(
    async () =>
      expect((await send('GET', api('/health'), undefined, { host: 'localhost' })).status).toBe(
        200,
      ),
    { timeout: 10_000, interval: 100 },
  );
  const made = await send('POST', api('/auth/setup'), {
    username: 'owner',
    password: password(),
    clientType: 'android',
    setupCode: code,
  });
  expect(made.status, made.text).toBe(200);
  ownerToken = made.body.token as string;
});

afterAll(async () => {
  if (child.exitCode === null) {
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await gone;
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('QA-004: the built hub, online', () => {
  it('[NFR-SEC-02] logs no password, session token or link token through recovery', async () => {
    const secrets = [password(), password()];
    const made = await signUp('meera', secrets[0]!);
    expect(made.status, made.text).toBe(200);
    secrets.push(made.body.token as string);
    const verify = await mailed('meera@example.test', 'verify');
    // Opening a mailed link loads the page: the token is in the path then.
    await send('GET', `/verify/${verify}`);
    expect((await send('POST', api('/auth/email/verify'), { token: verify })).status).toBe(204);
    await send('POST', api('/auth/forgot'), { identifier: 'meera@example.test' });
    const reset = await mailed('meera@example.test', 'reset');
    secrets.push(verify, reset);
    await send('GET', `/reset/${reset}?again=${reset}`);
    await send('POST', api('/auth/reset/info'), { token: reset });
    await send('POST', api('/auth/reset'), { token: reset, password: secrets[1]! });
    // Refusals must not echo what was sent either.
    for (const url of ['/auth/reset', '/auth/email/verify', '/auth/login']) {
      const bad = await send('POST', api(url), { token: reset, password: secrets[1], x: 1 });
      expect(bad.status, url).toBe(400);
      expect(bad.text, url).not.toContain(secrets[1]);
      expect(bad.text, url).not.toContain(reset);
    }
    await vi.waitFor(() => expect(out).toContain('/reset/[redacted]'));
    for (const value of [...secrets, code]) expect(out.includes(value)).toBe(false);
  });

  it('[NFR-SEC-01] a repeated or malformed X-Real-IP is one shared address, not a new one', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const spoof = i % 2 ? [`10.1.0.${i}`, `10.2.0.${i}`] : `10.3.0.${i}, 10.4.0.${i}`;
      statuses.push((await signUp(`bulk${i}`, password(), { 'x-real-ip': spoof })).status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
  });

  it('[NFR-REL-02] F-2: one unproven account cannot hold 100 live connections', async () => {
    const made = await signUp('hoarder', password());
    expect(made.status, made.text).toBe(200);
    const sockets: WebSocket[] = [];
    const open = () =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, {
          headers: { host: HOST, authorization: `Bearer ${made.body.token}` },
        });
        ws.on('error', () => resolve(false));
        ws.once('message', () => resolve(true));
        ws.once('close', () => resolve(false));
        sockets.push(ws);
      });
    try {
      const opened = await Promise.all(Array.from({ length: 100 }, open));
      expect(opened.filter(Boolean).length).toBeLessThan(100);
    } finally {
      for (const s of sockets) s.terminate();
    }
  });

  it.skipIf(process.platform === 'win32')(
    '[NFR-REL-02] F-2: sockets that never read leave the hub’s memory bounded',
    async () => {
      const made = await signUp('flooder', password());
      expect(made.status, made.text).toBe(200);
      const rss = () =>
        Number(
          spawnSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' }).stdout,
        ) / 1024;
      const before = rss();
      let peak = before;
      const sample = setInterval(() => (peak = Math.max(peak, rss())), 100);
      const sockets: WebSocket[] = [];
      /** Opens one socket that stops reading and keeps asking for answers. */
      const flood = (token: string) =>
        new Promise<void>((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`, {
            headers: { host: HOST, authorization: `Bearer ${token}` },
          });
          sockets.push(ws);
          ws.on('error', () => resolve());
          ws.once('open', () => {
            ws.pause();
            void (async () => {
              const ask = JSON.stringify({ type: 'client:ping', data: { nonce: 'n'.repeat(64) } });
              // About 6 MB of answers for each, far more than the kernel holds for a socket.
              // In batches, each waited for: a queue of a million writes would never leave here.
              for (let batch = 0; batch < 80 && ws.readyState === WebSocket.OPEN; batch++) {
                for (let i = 0; i < 499; i++) ws.send(ask);
                await new Promise((sent) => ws.send(ask, sent));
              }
              resolve();
            })();
          });
        });
      try {
        // 200 tries; the two accounts get 10 and 3.
        await Promise.all(
          Array.from({ length: 200 }, (_, i) =>
            flood(i % 2 ? ownerToken : (made.body.token as string)),
          ),
        );
        await new Promise((r) => setTimeout(r, 5_000));
      } finally {
        clearInterval(sample);
        for (const s of sockets) s.terminate();
      }
      // Generous: the bound is 13 sockets of 256 KiB, plus what Node holds on to.
      expect(peak - before, `${before} -> ${peak} MB`).toBeLessThan(200);
      expect(out).toContain('slow consumer');
      expect((await send('GET', api('/health'), undefined, { host: 'localhost' })).status).toBe(
        200,
      );
    },
    60_000,
  );

  it('[NFR-SEC-02] F-7: the database and its log are private to the hub’s user', () => {
    for (const name of ['nexus.db', 'nexus.db-wal'])
      expect(fs.statSync(path.join(dataDir, name)).mode & 0o077, name).toBe(0);
  });

  it('[NFR-SEC-02] the copies, the key and the mail folder are private', () => {
    const names = fs
      .readdirSync(dataDir)
      .filter((n) => n.includes('.daily-') || n === 'secret.key' || n === 'outbox');
    expect(names.length).toBeGreaterThanOrEqual(2);
    for (const name of names)
      expect(fs.statSync(path.join(dataDir, name)).mode & 0o077, name).toBe(0);
  });

  it('[NFR-SEC-02] NEXUS_BOOTSTRAP_PASSWORD is held to the password rule, and not echoed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-qa004-boot-'));
    const weak = 'password123';
    try {
      const run = spawnSync(process.execPath, args, {
        env: env({
          PORT: '0',
          NEXUS_DATA_DIR: dir,
          NEXUS_BOOTSTRAP_USER: 'owner',
          NEXUS_BOOTSTRAP_PASSWORD: weak,
        }),
        encoding: 'utf8',
        timeout: 15_000,
      });
      const text = run.stdout + run.stderr;
      expect(run.status, text).not.toBe(0);
      expect(text).toContain('NEXUS_BOOTSTRAP_PASSWORD rejected');
      expect(text).not.toContain(weak);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
