/**
 * ADR-0018 (BE-020): the built hub started as the online service (`NEXUS_HOSTED=1`), spoken to
 * as the host's proxy would. Nothing secret may reach stdout or the log, and no banner is printed.
 * The network guard is on: the mail service is never really called.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { freePort } from '../../src/ports.js';
import { HUB_ENTRY, NET_GUARD_MODULE } from '../../src/server.js';

const HOST = 'hub.example.test';
const ORIGIN = `https://${HOST}`;
const secrets = {
  NEXUS_SETUP_CODE: randomBytes(5).toString('hex'),
  NEXUS_SECRET_KEY: randomBytes(32).toString('base64'),
  NEXUS_GOOGLE_CLIENT_SECRET: `google-${randomBytes(12).toString('hex')}`,
  NEXUS_BREVO_API_KEY: `brevo-${randomBytes(12).toString('hex')}`,
};
const password = `pw-${randomBytes(9).toString('base64url')}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-online-'));
const envFile = path.join(dataDir, 'empty.env');
let port = 0;
let child: ChildProcess;
let out = '';

const env = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? '',
  NEXUS_ENV_FILE: envFile,
  NEXUS_DATA_DIR: dataDir,
  NEXUS_HOSTED: '1',
  NEXUS_PUBLIC_URL: ORIGIN,
  NEXUS_GOOGLE_CLIENT_ID: 'client.apps.example',
  NEXUS_MAIL_TRANSPORT: 'brevo',
  NEXUS_MAIL_FROM: 'AIROID <hub@example.test>',
  NEXUS_NET_GUARD: '1',
  ...secrets,
  ...extra,
});
const args = ['--import', pathToFileURL(NET_GUARD_MODULE).href, HUB_ENTRY];

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}
const send = (
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: object,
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
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += String(d)));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
      },
    );
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });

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
      expect((await send('GET', '/api/v1/health', { host: 'localhost' })).status).toBe(200),
    { timeout: 10_000, interval: 100 },
  );
});

afterAll(async () => {
  if (child.exitCode === null) {
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await gone;
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('the built hub, online', () => {
  it('[NFR-SEC-07] refuses strangers and takes the owner with the code', async () => {
    expect((await send('GET', '/api/v1/auth/setup', { host: `127.0.0.1:${port}` })).status).toBe(
      403,
    );
    const status = await send('GET', '/api/v1/auth/setup');
    expect(status.headers['strict-transport-security']).toBe('max-age=31536000');
    expect(JSON.parse(status.body)).toMatchObject({ codeRequired: true, hosted: true });

    const owner = { username: 'owner', password, clientType: 'web' };
    const wrong = await send(
      'POST',
      '/api/v1/auth/setup',
      {},
      { ...owner, setupCode: '0'.repeat(10) },
    );
    expect(wrong.status).toBe(403);
    const made = await send(
      'POST',
      '/api/v1/auth/setup',
      { 'x-real-ip': '203.0.113.5' },
      { ...owner, setupCode: secrets.NEXUS_SETUP_CODE.toUpperCase() },
    );
    expect(made.status, made.body).toBe(200);
    const cookie = made.headers['set-cookie']![0]!;
    expect(cookie).toMatch(/^__Host-nexus_session=[^;]+;.*Path=\/;.*Secure/);

    const session = cookie.split(';')[0]!;
    const logout = (origin: string) =>
      send('POST', '/api/v1/auth/logout', { cookie: session, origin });
    expect((await logout(`http://${HOST}`)).status).toBe(403);
    const start = await send('GET', '/api/v1/auth/google/start');
    expect(start.headers.location).toContain(
      encodeURIComponent(`${ORIGIN}/api/v1/auth/google/callback`),
    );
    expect((await logout(ORIGIN)).status).toBe(204);
  });

  it('[NFR-SEC-02] puts no secret in stdout or the log, even when mail fails', async () => {
    const signup = await send(
      'POST',
      '/api/v1/auth/signup',
      {},
      { username: 'meera', password, email: 'meera@example.test', clientType: 'android' },
    );
    expect(signup.status, signup.body).toBe(200);
    await vi.waitFor(() => expect(out).toContain('NET-GUARD VIOLATION'));
    const gone = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
    child.kill('SIGTERM');
    expect(await gone).toBe(0);
    const lower = out.toLowerCase();
    for (const [name, value] of Object.entries(secrets))
      expect(lower.includes(value.toLowerCase()), name).toBe(false);
    expect(out).not.toContain(password);
    expect(out).not.toContain('is running.');
    expect(out).not.toContain('nexus://');
    expect(out).not.toContain('listening at http');
    expect(out).not.toMatch(/setup code:/i);
    expect(out).toContain('hosted hub is running');
    expect(fs.readdirSync(dataDir).filter((n) => n.startsWith('nexus.db.daily-'))).toHaveLength(1);
  });

  it('[NFR-SEC-07] does not start with unsafe settings, and says why without the values', () => {
    const refused: [Record<string, string>, RegExp][] = [
      [{ NEXUS_PUBLIC_URL: 'http://hub.example.test' }, /NEXUS_PUBLIC_URL/],
      [{ NEXUS_LAN: '1' }, /NEXUS_LAN/],
      [{ NEXUS_UDP: '1' }, /UDP/],
      [{ NEXUS_MAIL_TRANSPORT: 'file' }, /NEXUS_MAIL_TRANSPORT/],
      [{ NEXUS_SETUP_CODE: 'abc12' }, /NEXUS_SETUP_CODE must be 10/],
    ];
    for (const [extra, why] of refused) {
      const run = spawnSync(process.execPath, args, {
        env: env({ PORT: '0', ...extra }),
        encoding: 'utf8',
        timeout: 10_000,
      });
      const text = run.stdout + run.stderr;
      expect(run.status, text).not.toBe(0);
      expect(text).toMatch(why);
      for (const value of Object.values(secrets)) expect(text).not.toContain(value);
      expect(text).not.toContain('abc12');
    }
  }, 60_000); // five starts, one after another, each with 10 s
});
