/**
 * Account lifecycle (ADR-0014): single-use join and reset links, their mail, and the admin-only
 * account event log. Shared by the account, join and Google routes.
 */
import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { AccountEventType, AccountLink, User } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import { createAttemptLimiter } from '../../core/limiter.js';
import type { AccountTokenKind, UserRecord } from '../../core/repositories.js';
import type { ModuleDeps } from '../../server/deps.js';
import {
  accountMail,
  alreadyRegisteredMail,
  emailChangedMail,
  forgotMail,
  passwordChangedMail,
  verifyMail,
  type Mail,
  type Mailer,
} from '../mail/index.js';
import { generateToken, hashToken } from './crypto.js';

/** Invitations, admin reset links and verification links. */
export const LINK_TTL_MS = 48 * 60 * 60 * 1000;
/** A reset link anyone can ask for (WAVE8_PLAN §5.3). */
export const FORGOT_TTL_MS = 60 * 60 * 1000;
/** Verify and "you already have an account" mails to one address, over all accounts. */
export const MAILS_PER_TARGET = { max: 3, windowMs: 60 * 60 * 1000 };
/**
 * The daily cap in tenths: verify and "already registered" mails, and reset links anyone can ask
 * for. Invitations, notices and an admin's reset links have the rest. No kind can use another's.
 */
export const VERIFICATION_TENTHS_OF_CAP = 6;
export const FORGOT_TENTHS_OF_CAP = 3;
/** Sign-ups with an address, address changes and resends from one client address. */
export const EMAIL_ASKS_PER_ADDRESS = { max: 15, windowMs: 24 * 60 * 60 * 1000 };

/**
 * The key of the per-address limit: `+tag` is the same inbox, and Gmail also ignores dots and has
 * two domain names. Never stored or mailed to.
 */
export function inboxKey(email: string): string {
  const at = email.lastIndexOf('@');
  let local = email.slice(0, at).split('+')[0]!;
  let domain = email.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replaceAll('.', '');
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

type InviteOrReset = Exclude<AccountTokenKind, 'verify'>;
const PATHS: Record<AccountTokenKind, string> = {
  invite: 'join',
  reset: 'reset',
  verify: 'verify',
};

export const publicUser = (u: UserRecord): User => ({
  id: u.id,
  username: u.username,
  role: u.role,
  status: u.status,
  ...(u.email !== undefined ? { email: u.email } : {}),
  ...(u.pendingEmail !== undefined ? { pendingEmail: u.pendingEmail } : {}),
  createdAt: u.createdAt,
});

export interface LifecycleOptions {
  mailer: Mailer;
  /** Base of join and reset links, without a trailing slash. */
  linkBase: () => string;
}

export function createLifecycle(deps: ModuleDeps, opts: LifecycleOptions) {
  const { repos, clock, ids, log } = deps;
  const { mailer } = opts;

  const record = (type: AccountEventType, user: UserRecord, actorId?: string) => {
    repos.accountEvents.append({
      id: ids.next('event'),
      type,
      userId: user.id,
      username: user.username,
      ...(actorId && actorId !== user.id ? { actorId } : {}),
      timestamp: clock.nowIso(),
    });
    log.info({ userId: user.id, ...(actorId ? { actorId } : {}) }, type);
  };

  /** Makes a new token (older ones of the same kind stop working). */
  const newToken = (
    user: UserRecord,
    kind: AccountTokenKind,
    ttlMs: number,
    delivery: 'queued' | 'manual',
    email?: string,
  ) => {
    const token = generateToken();
    const tokenHash = hashToken(token);
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    repos.accountTokens.replace({
      tokenHash,
      userId: user.id,
      kind,
      createdAt: now.toISOString(),
      expiresAt,
      delivery,
      ...(email !== undefined ? { email } : {}),
    });
    return { tokenHash, expiresAt, link: `${opts.linkBase()}/${PATHS[kind]}/${token}` };
  };

  const canSend = () => mailer.transport !== 'none';

  // Each kind of mail has its own part of the daily cap.
  const tenths = (n: number) => Math.floor((mailer.dailyMax * n) / 10);
  const verify = tenths(VERIFICATION_TENTHS_OF_CAP);
  const reset = tenths(FORGOT_TENTHS_OF_CAP);
  const part = (size: number) => {
    const used = createAttemptLimiter({
      clock,
      max: Math.max(1, size),
      windowMs: 24 * 60 * 60 * 1000,
    });
    /** Counts one mail; false when the part is used up. */
    return () => {
      if (size === 0 || used.retryAfterMs('all') > 0) return false;
      used.record('all');
      return true;
    };
  };
  const shares = {
    verify: part(verify),
    reset: part(reset),
    other: part(mailer.dailyMax - verify - reset),
  };

  const outcome = (user: UserRecord, tokenHash: string | undefined) => (ok: boolean) => {
    try {
      if (tokenHash) repos.accountTokens.setDelivery(tokenHash, ok ? 'sent' : 'failed');
      if (!ok) record('mail.failed', user);
    } catch (err) {
      log.error({ err, userId: user.id }, 'mail outcome not stored');
    }
  };

  /** Queues a mail about `user`; a failure is stored on the link and in the account events. */
  const post = (mail: Mail, user: UserRecord, tokenHash?: string) =>
    mailer.send(mail, outcome(user, tokenHash));

  /** The same, for a mail that has not yet been counted: invitations, notices, admin resets. */
  const postOther = (mail: Mail, user: UserRecord, tokenHash?: string) => {
    if (shares.other()) return post(mail, user, tokenHash);
    queueMicrotask(() => outcome(user, tokenHash)(false));
  };

  // Anyone can make the hub mail an address they typed, so those mails are limited twice.
  const perTarget = createAttemptLimiter({ clock, ...MAILS_PER_TARGET });
  const asks = createAttemptLimiter({ clock, ...EMAIL_ASKS_PER_ADDRESS });
  /** False when this mail must not go. The caller's answer is the same either way. */
  const mayMail = (email: string, user: UserRecord) => {
    const key = inboxKey(email);
    if (perTarget.retryAfterMs(key) > 0) return false;
    perTarget.record(key);
    if (shares.verify()) return true;
    record('mail.failed', user);
    return false;
  };

  return {
    record,
    mailTransport: mailer.transport,
    canSend,

    /** One of a client address's requests that can mail a typed address; 429 past the limit. */
    takeEmailAsk(address: string, reply: FastifyReply) {
      const wait = asks.retryAfterMs(address);
      if (wait > 0) {
        const seconds = Math.ceil(wait / 1000);
        reply.header('retry-after', seconds);
        throw new NexusError('RATE_LIMITED', `Too many requests; retry in ${seconds} s`);
      }
      asks.record(address);
    },

    /** The user as admins see it: with the outstanding invitation, if any. */
    adminView(u: UserRecord): User {
      const t =
        u.status === 'invited' ? repos.accountTokens.findForUser(u.id, 'invite') : undefined;
      return {
        ...publicUser(u),
        ...(t ? { invitation: { expiresAt: t.expiresAt, delivery: t.delivery } } : {}),
      };
    },

    /**
     * An invitation or an admin's reset link, mailed. Without a mail transport the link is in the
     * result, once.
     */
    issueLink(user: UserRecord, kind: InviteOrReset, by: string): AccountLink {
      const delivery = canSend() ? 'queued' : 'manual';
      const { tokenHash, expiresAt, link } = newToken(user, kind, LINK_TTL_MS, delivery);
      if (delivery === 'manual') return { expiresAt, delivery, link };
      postOther(
        accountMail({
          kind,
          to: user.email!,
          name: user.username,
          by,
          link,
          hubUrl: opts.linkBase(),
          expiresAt,
        }),
        user,
        tokenHash,
      );
      return { expiresAt, delivery };
    },

    /** A short reset link to the verified address. Call only when `canSend()`. */
    mailForgotLink(user: UserRecord) {
      // Before the token: a mail that cannot go must not end the last link.
      if (!shares.reset()) return record('mail.failed', user);
      const { tokenHash, expiresAt, link } = newToken(user, 'reset', FORGOT_TTL_MS, 'queued');
      post(forgotMail({ to: user.email!, name: user.username, link, expiresAt }), user, tokenHash);
      record('password.reset_requested', user);
    },

    /**
     * Stores `email` as waiting and mails its verification link. If another account has the
     * address, the caller learns nothing: that address is told instead (WAVE8_PLAN §5.2).
     */
    startVerification(user: UserRecord, email: string) {
      // A new address ends the old links; a resend that is dropped keeps the last one.
      if (repos.users.get(user.id)?.pendingEmail !== email)
        repos.accountTokens.deleteForUser(user.id, 'verify');
      repos.users.setPendingEmail(user.id, email);
      if (!canSend() || !mayMail(email, user)) return;
      const owner = repos.users.findByEmail(email);
      if (owner && owner.id !== user.id) {
        post(
          alreadyRegisteredMail({ to: email, name: owner.username, hubUrl: opts.linkBase() }),
          owner,
        );
        return;
      }
      const made = newToken(user, 'verify', LINK_TTL_MS, 'queued', email);
      post(
        verifyMail({
          to: email,
          name: user.username,
          link: made.link,
          expiresAt: made.expiresAt,
        }),
        user,
        made.tokenHash,
      );
    },

    /** Tells a verified address that another one has replaced it. */
    emailReplaced(user: UserRecord, oldEmail: string) {
      if (!canSend()) return;
      postOther(
        emailChangedMail({ to: oldEmail, name: user.username, hubUrl: opts.linkBase() }),
        user,
      );
    },

    /** Tells the verified address, after every change or reset of the password. */
    passwordChanged(userId: string) {
      const user = repos.users.get(userId);
      if (!user?.email || !canSend()) return;
      postOther(
        passwordChangedMail({ to: user.email, name: user.username, hubUrl: opts.linkBase() }),
        user,
      );
    },

    /** The account a link is for. Unknown, used, replaced and expired links all answer 410. */
    openLink(token: string, kind: AccountTokenKind) {
      const gone = () => new NexusError('GONE', 'This link has been used or has expired');
      const hash = hashToken(token);
      const rec = repos.accountTokens.find(hash);
      if (!rec || !timingSafeEqual(Buffer.from(rec.tokenHash), Buffer.from(hash))) throw gone();
      if (rec.kind !== kind || rec.usedAt || Date.parse(rec.expiresAt) <= clock.now().getTime())
        throw gone();
      const user = repos.users.get(rec.userId);
      if (!user || user.status !== (kind === 'invite' ? 'invited' : 'active')) throw gone();
      return {
        user,
        expiresAt: rec.expiresAt,
        /** The address a `verify` link confirms. */
        email: rec.email,
        /** Call inside a transaction: only one caller can use the link. */
        use() {
          if (!repos.accountTokens.markUsed(hash, clock.nowIso())) throw gone();
        },
      };
    },

    /** Mail that was still queued when the hub stopped will never be sent: show it as failed. */
    failStaleMail() {
      for (const u of repos.users.list()) {
        const t = repos.accountTokens.findForUser(u.id, 'invite');
        if (t?.delivery === 'queued') repos.accountTokens.setDelivery(t.tokenHash, 'failed');
      }
    },
  };
}
export type Lifecycle = ReturnType<typeof createLifecycle>;
