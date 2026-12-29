/**
 * Outgoing mail (ADR-0014): `smtp` (nodemailer), `brevo` (Brevo's HTTPS API, for hosts that block
 * SMTP), `file` (.eml files in <dataDir>/outbox, for development and tests; nothing serves that
 * folder) or `none` (the admin shares the link). All share one daily cap.
 *
 * Configuration comes from the environment and holds secrets: it is never logged, and errors are
 * scrubbed before they are. Sending happens outside the request, with retries.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { MailStatus } from '@nexus/contracts';
import type { Clock, TimerHandle } from '../../core/clock.js';
import { createAttemptLimiter } from '../../core/limiter.js';
import type { Logger } from '../../core/logger.js';

import type { Mail } from './templates.js';

export {
  accountMail,
  alreadyRegisteredMail,
  emailChangedMail,
  forgotMail,
  passwordChangedMail,
  verifyMail,
  type AccountMailInput,
  type Mail,
} from './templates.js';

export type MailTransport = MailStatus['transport'];

export interface SmtpSettings {
  url?: string;
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  secure?: boolean;
}

export interface MailSettings {
  transport: MailTransport;
  from: string;
  smtp?: SmtpSettings;
  brevo?: { apiKey: string };
  /** NEXUS_MAIL_DAILY_MAX; DEFAULT_DAILY_MAX when absent. */
  dailyMax?: number;
}

const DEFAULT_FROM = 'AIROID <no-reply@airoid.local>';
/** Waits before the second and third attempt. */
export const RETRY_DELAYS_MS = [2_000, 10_000];
export const DEFAULT_DAILY_MAX = 100;
const DAY_MS = 24 * 60 * 60_000;
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

const value = (env: NodeJS.ProcessEnv, key: string) => env[key]?.trim() || undefined;

/** Reads NEXUS_MAIL_*, NEXUS_SMTP_* and NEXUS_BREVO_*. Without SMTP settings: `none`. */
export function mailSettings(env: NodeJS.ProcessEnv): MailSettings {
  const url = value(env, 'NEXUS_SMTP_URL');
  const host = value(env, 'NEXUS_SMTP_HOST');
  const raw = value(env, 'NEXUS_MAIL_TRANSPORT') ?? (url || host ? 'smtp' : 'none');
  if (raw !== 'smtp' && raw !== 'brevo' && raw !== 'file' && raw !== 'none')
    throw new Error('NEXUS_MAIL_TRANSPORT must be smtp, brevo, file or none');
  const from = value(env, 'NEXUS_MAIL_FROM');
  const max = value(env, 'NEXUS_MAIL_DAILY_MAX');
  if (max !== undefined && !/^[1-9]\d{0,6}$/.test(max))
    throw new Error('NEXUS_MAIL_DAILY_MAX must be a whole number from 1');
  const cap = max ? { dailyMax: Number(max) } : {};
  if (raw === 'brevo') {
    const apiKey = value(env, 'NEXUS_BREVO_API_KEY');
    if (!apiKey) throw new Error('NEXUS_MAIL_TRANSPORT=brevo needs NEXUS_BREVO_API_KEY');
    if (!from) throw new Error('NEXUS_MAIL_FROM is required with Brevo');
    return { transport: raw, from, brevo: { apiKey }, ...cap };
  }
  if (raw !== 'smtp') return { transport: raw, from: from ?? DEFAULT_FROM, ...cap };
  if (!url && !host)
    throw new Error('NEXUS_MAIL_TRANSPORT=smtp needs NEXUS_SMTP_URL or NEXUS_SMTP_HOST');
  const port = value(env, 'NEXUS_SMTP_PORT');
  if (port !== undefined && !/^\d{1,5}$/.test(port))
    throw new Error('NEXUS_SMTP_PORT must be a port number');
  const user = value(env, 'NEXUS_SMTP_USER');
  const pass = env.NEXUS_SMTP_PASS || undefined;
  const secure = value(env, 'NEXUS_SMTP_SECURE');
  const sender = from ?? user;
  if (!sender) throw new Error('NEXUS_MAIL_FROM is required with SMTP');
  return {
    transport: 'smtp',
    from: sender,
    ...cap,
    smtp: url
      ? { url }
      : {
          host: host!,
          ...(port ? { port: Number(port) } : {}),
          ...(user ? { user } : {}),
          ...(pass ? { pass } : {}),
          ...(secure ? { secure: secure === '1' || secure === 'true' } : {}),
        },
  };
}

export interface MailerDeps {
  dataDir: string;
  log: Logger;
  clock: Clock;
  /** Test seam: replaces the transport's single send attempt. */
  attempt?: (mail: Mail) => Promise<void>;
  retryDelaysMs?: number[];
  /** Test seams for `brevo`. The address is not configurable: the key goes to Brevo only. */
  brevoUrl?: string;
  timeoutMs?: number;
}

export interface Mailer {
  readonly transport: MailTransport;
  /** Mails sent in any 24 hours at most. */
  readonly dailyMax: number;
  /** Queues a mail; `done` reports the outcome. Never throws. No-op for `none`. */
  send(mail: Mail, done: (ok: boolean) => void): void;
  /** Resolves when nothing is being sent or waiting for a retry. */
  idle(): Promise<void>;
  /** Drops pending retries; their `done` is not called. */
  close(): void;
}

const TIMEOUT_MS = 15_000;

/** "Name <address>" or a bare address, as Brevo wants it. */
function senderOf(from: string): { name?: string; email: string } {
  const m = /^\s*"?(.*?)"?\s*<([^<>]+)>\s*$/.exec(from);
  if (!m) return { email: from.trim() };
  return { ...(m[1] ? { name: m[1] } : {}), email: m[2]!.trim() };
}

/** https://developers.brevo.com/reference/send-transac-email */
function brevoAttempt(
  settings: MailSettings,
  { brevoUrl = BREVO_URL, timeoutMs = TIMEOUT_MS }: MailerDeps,
): (mail: Mail) => Promise<void> {
  const { apiKey } = settings.brevo!;
  const sender = senderOf(settings.from);
  return async (mail) => {
    const res = await fetch(brevoUrl, {
      method: 'POST',
      redirect: 'error', // the key must never follow one
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender,
        to: [{ email: mail.to }],
        subject: mail.subject,
        textContent: mail.text,
        htmlContent: mail.html,
      }),
    });
    await res.body?.cancel(); // the answer can echo the request: read nothing
    if (!res.ok) throw Object.assign(new Error('mail refused'), { code: `HTTP_${res.status}` });
  };
}

function singleAttempt(settings: MailSettings, deps: MailerDeps): (mail: Mail) => Promise<void> {
  if (settings.transport === 'brevo') return brevoAttempt(settings, deps);
  const { dataDir, clock } = deps;
  if (settings.transport === 'file') {
    const composer = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const outbox = path.join(dataDir, 'outbox');
    return async (mail) => {
      const info = await composer.sendMail({ from: settings.from, ...mail });
      fs.mkdirSync(outbox, { recursive: true, mode: 0o700 });
      const name = `${clock.now().getTime()}-${randomBytes(4).toString('hex')}.eml`;
      fs.writeFileSync(path.join(outbox, name), info.message as Buffer, { mode: 0o600 });
    };
  }
  const s = settings.smtp!;
  const timeouts = {
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  };
  const smtp = s.url
    ? nodemailer.createTransport({ url: s.url, ...timeouts })
    : nodemailer.createTransport({
        host: s.host,
        port: s.port ?? (s.secure ? 465 : 587),
        secure: s.secure ?? s.port === 465,
        ...(s.user ? { auth: { user: s.user, pass: s.pass ?? '' } } : {}),
        ...timeouts,
      });
  return async (mail) => {
    await smtp.sendMail({ from: settings.from, ...mail });
  };
}

export function createMailer(settings: MailSettings, deps: MailerDeps): Mailer {
  const attempt =
    deps.attempt ?? (settings.transport === 'none' ? undefined : singleAttempt(settings, deps));
  const delays = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
  const timers = new Set<TimerHandle>();
  let pending = 0;
  let closed = false;
  const waiters: (() => void)[] = [];
  const dailyMax = settings.dailyMax ?? DEFAULT_DAILY_MAX;
  const today = createAttemptLimiter({
    clock: deps.clock,
    max: dailyMax,
    windowMs: DAY_MS,
  });

  const settle = () => {
    if (--pending === 0) for (const w of waiters.splice(0)) w();
  };

  const run = (mail: Mail, done: (ok: boolean) => void, tried: number) => {
    void attempt!(mail).then(
      () => {
        if (!closed) done(true);
        settle();
      },
      (err: unknown) => {
        if (closed) return settle();
        // Only the error code: SMTP messages can echo the configuration or the recipient.
        const code = (err as { code?: unknown }).code;
        deps.log.warn(
          { code: typeof code === 'string' ? code : 'unknown', attempt: tried + 1 },
          'mail not sent',
        );
        const delay = delays[tried];
        if (delay === undefined) {
          done(false);
          return settle();
        }
        const timer = deps.clock.setTimeout(() => {
          timers.delete(timer);
          run(mail, done, tried + 1);
        }, delay);
        timers.add(timer);
      },
    );
  };

  return {
    transport: settings.transport,
    dailyMax,
    send: (mail, done) => {
      if (!attempt || closed) return;
      pending++;
      if (today.retryAfterMs('all') > 0) {
        deps.log.warn({ code: 'daily_cap' }, 'mail not sent');
        queueMicrotask(() => {
          if (!closed) done(false);
          if (!closed) settle();
        });
        return;
      }
      today.record('all');
      run(mail, done, 0);
    },
    idle: () => (pending === 0 ? Promise.resolve() : new Promise((r) => waiters.push(r))),
    close: () => {
      closed = true;
      for (const t of timers) deps.clock.clearTimeout(t);
      timers.clear();
      pending = 0;
      for (const w of waiters.splice(0)) w();
    },
  };
}
