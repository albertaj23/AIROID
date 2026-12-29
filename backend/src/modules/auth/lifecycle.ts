/**
 * Account lifecycle (ADR-0014): single-use join and reset links, their mail, and the admin-only
 * account event log. Shared by the account, join and Google routes.
 */
import { timingSafeEqual } from 'node:crypto';
import type { AccountEventType, AccountLink, User } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { AccountTokenKind, UserRecord } from '../../core/repositories.js';
import type { ModuleDeps } from '../../server/deps.js';
import { accountMail, type Mailer } from '../mail/index.js';
import { generateToken, hashToken } from './crypto.js';

export const LINK_TTL_MS = 48 * 60 * 60 * 1000;

export const publicUser = (u: UserRecord): User => ({
  id: u.id,
  username: u.username,
  role: u.role,
  status: u.status,
  ...(u.email !== undefined ? { email: u.email } : {}),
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

  return {
    record,
    mailTransport: mailer.transport,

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
     * Makes a new link (older ones of the same kind stop working) and mails it. Without a mail
     * transport the link is in the result, once.
     */
    issueLink(user: UserRecord, kind: AccountTokenKind, by: string): AccountLink {
      const token = generateToken();
      const tokenHash = hashToken(token);
      const now = clock.now();
      const expiresAt = new Date(now.getTime() + LINK_TTL_MS).toISOString();
      const delivery = mailer.transport === 'none' ? 'manual' : 'queued';
      repos.accountTokens.replace({
        tokenHash,
        userId: user.id,
        kind,
        createdAt: now.toISOString(),
        expiresAt,
        delivery,
      });
      const base = opts.linkBase();
      const link = `${base}/${kind === 'invite' ? 'join' : 'reset'}/${token}`;
      if (delivery === 'manual') return { expiresAt, delivery, link };
      mailer.send(
        accountMail({
          kind,
          to: user.email!,
          name: user.username,
          by,
          link,
          hubUrl: base,
          expiresAt,
        }),
        (ok) => {
          try {
            repos.accountTokens.setDelivery(tokenHash, ok ? 'sent' : 'failed');
            if (!ok) record('mail.failed', user);
          } catch (err) {
            log.error({ err, userId: user.id }, 'mail outcome not stored');
          }
        },
      );
      return { expiresAt, delivery };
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
