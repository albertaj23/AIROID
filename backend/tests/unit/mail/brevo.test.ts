/** The Brevo HTTPS transport (WAVE8_PLAN §2) against a local fake, and the daily cap. */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../src/core/clock.js';
import type { Logger } from '../../../src/core/logger.js';
import { createMailer, mailSettings, type Mail } from '../../../src/modules/mail/index.js';

const KEY = `test-${randomBytes(16).toString('hex')}`;
const mail: Mail = { to: 'sam@example.com', subject: 'Hello', text: 'plain', html: '<p>rich</p>' };
const env = {
  NEXUS_MAIL_TRANSPORT: 'brevo',
  NEXUS_BREVO_API_KEY: KEY,
  NEXUS_MAIL_FROM: 'AIROID <hub@example.com>',
};

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

interface Seen {
  method?: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
}
/** Answers with the given statuses in turn (the last one repeats); 0 never answers. */
async function fake(...statuses: number[]) {
  const seen: Seen[] = [];
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ method: req.method, headers: req.headers, body: JSON.parse(body) });
      const status = statuses[Math.min(seen.length, statuses.length) - 1]!;
      if (!status) return;
      res.writeHead(status, status === 302 ? { location: '/elsewhere' } : {});
      res.end(JSON.stringify({ message: `echo ${KEY} ${mail.to}` }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v3/smtp/email`;
  return { url, seen };
}

const logged: unknown[] = [];
const log = new Proxy(
  {},
  {
    get:
      () =>
      (...a: unknown[]) =>
        logged.push(a),
  },
) as Logger;
const send = async (url: string, settings = mailSettings(env), extra = {}) => {
  const clock = new FakeClock('2026-12-29T10:00:00.000Z');
  const m = createMailer(settings, {
    dataDir: '/nonexistent',
    log,
    clock,
    brevoUrl: url,
    retryDelaysMs: [],
    ...extra,
  });
  const once = () =>
    new Promise<boolean>((resolve) => {
      m.send(mail, resolve);
    });
  return { m, clock, once };
};

describe('brevo settings', () => {
  it('needs the key and a sender', () => {
    expect(mailSettings(env)).toMatchObject({ transport: 'brevo' });
    for (const missing of ['NEXUS_BREVO_API_KEY', 'NEXUS_MAIL_FROM'])
      expect(() => mailSettings({ ...env, [missing]: '' })).toThrow(missing);
    for (const bad of ['0', '-1', 'many'])
      expect(() => mailSettings({ NEXUS_MAIL_DAILY_MAX: bad })).toThrow('NEXUS_MAIL_DAILY_MAX');
  });
});

describe('brevo transport', () => {
  it('posts the documented request with the key in the api-key header', async () => {
    const f = await fake(201);
    expect(await (await send(f.url)).once()).toBe(true);
    expect(f.seen[0]!.method).toBe('POST');
    expect(f.seen[0]!.headers['api-key']).toBe(KEY);
    expect(f.seen[0]!.headers['content-type']).toBe('application/json');
    expect(f.seen[0]!.body).toEqual({
      sender: { name: 'AIROID', email: 'hub@example.com' },
      to: [{ email: 'sam@example.com' }],
      subject: 'Hello',
      textContent: 'plain',
      htmlContent: '<p>rich</p>',
    });
  });

  it('retries a refusal, gives up, follows no redirect and never logs key or address', async () => {
    logged.length = 0;
    for (const status of [401, 302]) {
      const f = await fake(status);
      const { once, clock } = await send(f.url, mailSettings(env), { retryDelaysMs: [10] });
      const result = once();
      while (f.seen.length < 1) await new Promise((r) => setTimeout(r, 5));
      await new Promise((r) => setTimeout(r, 30));
      clock.advance(10);
      expect(await result).toBe(false);
      expect(f.seen).toHaveLength(2);
      server!.close();
    }
    const text = JSON.stringify(logged);
    expect(text).toContain('HTTP_401');
    expect(text).not.toContain(KEY);
    expect(text).not.toContain('example.com');
  });

  it('gives up on a server that never answers', async () => {
    const f = await fake(0);
    expect(await (await send(f.url, mailSettings(env), { timeoutMs: 50 })).once()).toBe(false);
  });

  it('counts a daily cap for every transport, and frees it after a day', async () => {
    const f = await fake(201);
    const { once, clock, m } = await send(
      f.url,
      mailSettings({ ...env, NEXUS_MAIL_DAILY_MAX: '2' }),
    );
    expect([await once(), await once(), await once()]).toEqual([true, true, false]);
    expect(f.seen).toHaveLength(2);
    clock.advance(24 * 60 * 60_000);
    expect(await once()).toBe(true);
    await m.idle();
  });

  it('caps at 100 a day by default', async () => {
    let n = 0;
    const { once } = await send('http://127.0.0.1:1', mailSettings(env), {
      attempt: async () => void n++,
    });
    for (let i = 0; i < 101; i++) await once();
    expect(n).toBe(100);
  });
});
