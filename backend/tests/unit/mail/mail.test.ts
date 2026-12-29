/** ADR-0014 mail: settings, the file transport, retries and what never reaches the log. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../src/core/clock.js';
import { silentLogger } from '../../../src/core/logger.js';
import {
  RETRY_DELAYS_MS,
  accountMail,
  createMailer,
  mailSettings,
} from '../../../src/modules/mail/index.js';

const mail = accountMail({
  kind: 'invite',
  to: 'sam@example.com',
  name: '<sam>',
  by: 'admin',
  link: 'http://hub.local/join/abc?a=1&b=2',
  hubUrl: 'http://hub.local',
  expiresAt: '2026-12-25T10:00:00.000Z',
});
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-mail-'));

describe('mail settings', () => {
  it('defaults to none, or smtp once a server is configured', () => {
    expect(mailSettings({}).transport).toBe('none');
    const url = mailSettings({
      NEXUS_SMTP_URL: 'smtps://u:p@mail.example:465',
      NEXUS_MAIL_FROM: 'hub@example.com',
    });
    expect(url).toMatchObject({ transport: 'smtp', from: 'hub@example.com' });
    expect(
      mailSettings({
        NEXUS_SMTP_HOST: 'mail.example',
        NEXUS_SMTP_PORT: '587',
        NEXUS_SMTP_USER: 'hub@example.com',
        NEXUS_SMTP_PASS: 'not-a-real-password',
        NEXUS_SMTP_SECURE: '0',
      }),
    ).toEqual({
      transport: 'smtp',
      from: 'hub@example.com',
      smtp: {
        host: 'mail.example',
        port: 587,
        user: 'hub@example.com',
        pass: 'not-a-real-password',
        secure: false,
      },
    });
  });

  it('refuses a half-made configuration', () => {
    for (const env of [
      { NEXUS_MAIL_TRANSPORT: 'pigeon' },
      { NEXUS_MAIL_TRANSPORT: 'smtp' },
      { NEXUS_SMTP_HOST: 'h' },
      { NEXUS_SMTP_HOST: 'h', NEXUS_MAIL_FROM: 'a@b.co', NEXUS_SMTP_PORT: 'x' },
    ])
      expect(() => mailSettings(env)).toThrow(/NEXUS_/);
  });
});

describe('mailer', () => {
  it('file transport writes a private .eml with escaped HTML', async () => {
    const dataDir = dir();
    const m = createMailer(mailSettings({ NEXUS_MAIL_TRANSPORT: 'file' }), {
      dataDir,
      log: silentLogger,
      clock: new FakeClock('2026-12-23T10:00:00.000Z'),
    });
    let ok: boolean | undefined;
    m.send(mail, (r) => (ok = r));
    await m.idle();
    expect(ok).toBe(true);
    const [file] = fs.readdirSync(path.join(dataDir, 'outbox'));
    const full = path.join(dataDir, 'outbox', file!);
    expect(file).toMatch(/\.eml$/);
    expect(fs.statSync(full).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(full, 'utf8')).toContain('To: sam@example.com');
    expect(mail.html).toContain('&lt;sam&gt;');
    expect(mail.html).toContain('a=1&amp;b=2');
  });

  it('retries, then reports failure without logging the server’s message', async () => {
    const clock = new FakeClock('2026-12-23T10:00:00.000Z');
    const lines: string[] = [];
    const log = {
      ...silentLogger,
      warn: (o: object | string, msg?: string) => void lines.push(`${JSON.stringify(o)} ${msg}`),
    };
    let attempts = 0;
    const m = createMailer(mailSettings({ NEXUS_MAIL_TRANSPORT: 'file' }), {
      dataDir: dir(),
      log,
      clock,
      attempt: async () => {
        attempts++;
        throw Object.assign(new Error('535 rejected hunter2-not-real'), { code: 'EAUTH' });
      },
    });
    let ok: boolean | undefined;
    m.send(mail, (r) => (ok = r));
    for (const delay of RETRY_DELAYS_MS) {
      await new Promise((r) => setImmediate(r));
      expect(ok).toBeUndefined();
      clock.advance(delay);
    }
    await m.idle();
    expect([attempts, ok]).toEqual([3, false]);
    expect(lines.join()).toContain('EAUTH');
    expect(lines.join()).not.toContain('hunter2');
  });

  it('none sends nothing; close drops a pending retry', async () => {
    const deps = { dataDir: dir(), log: silentLogger, clock: new FakeClock(0 as never) };
    const none = createMailer(mailSettings({}), deps);
    none.send(mail, () => expect.fail('nothing to report'));
    await none.idle();
    const m = createMailer(mailSettings({ NEXUS_MAIL_TRANSPORT: 'file' }), {
      ...deps,
      attempt: async () => Promise.reject(new Error('down')),
    });
    m.send(mail, () => expect.fail('closed'));
    await new Promise((r) => setImmediate(r));
    m.close();
    await m.idle();
  });
});
