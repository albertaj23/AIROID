/**
 * Verified email and forgotten passwords (ADR-0019, WAVE8_PLAN §5.2, §5.3).
 *
 *   public:    POST /auth/forgot          (always the same answer, the work done after it)
 *              POST /auth/email/verify
 *   protected: POST /auth/email, POST /auth/email/resend
 *
 * Nothing here says whether an account or an address exists.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccountTokenRequest, ForgotPasswordRequest, SetEmailRequest } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import { createAttemptLimiter, type AttemptLimiter } from '../../core/limiter.js';
import type { ModuleDeps } from '../../server/deps.js';
import { clientIp, route } from '../../server/http.js';
import { UNUSED_ACCOUNT_TTL_MS } from './accounts.js';
import { verifyPassword } from './crypto.js';
import type { Lifecycle } from './lifecycle.js';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** Reset links mailed to one account. */
export const RESETS_PER_ACCOUNT = { max: 3, windowMs: HOUR_MS };
export const RESETS_PER_ACCOUNT_A_DAY = { max: 5, windowMs: DAY_MS };
/** "Forgot password" requests from one address. */
export const FORGOT_PER_ADDRESS = { max: 10, windowMs: HOUR_MS };
export const FORGOT_PER_ADDRESS_A_DAY = { max: 20, windowMs: DAY_MS };
/** Set, change and resend of an address, per account. */
export const EMAILS_PER_ACCOUNT = { max: 5, windowMs: HOUR_MS };

export interface RecoveryContext {
  deps: ModuleDeps;
  lifecycle: Lifecycle;
  requireCtx(req: FastifyRequest): { user: { id: string } };
  rateLimit: { max: number; timeWindow: number };
}

export function createRecovery(ctx: RecoveryContext) {
  const { repos, clock, log } = ctx.deps;
  const { lifecycle } = ctx;
  const limited = { config: { rateLimit: ctx.rateLimit } };
  const resets = [RESETS_PER_ACCOUNT, RESETS_PER_ACCOUNT_A_DAY].map((l) =>
    createAttemptLimiter({ clock, ...l }),
  );
  const askers = [FORGOT_PER_ADDRESS, FORGOT_PER_ADDRESS_A_DAY].map((l) =>
    createAttemptLimiter({ clock, ...l }),
  );
  const emails = createAttemptLimiter({ clock, ...EMAILS_PER_ACCOUNT });
  // A password is verified when an address is set, so that has the login rate limit too.
  const confirmations = createAttemptLimiter({
    clock,
    max: ctx.rateLimit.max,
    windowMs: ctx.rateLimit.timeWindow,
  });
  let stopped = false;

  const take = (limiter: AttemptLimiter, key: string, reply: FastifyReply) => {
    const wait = limiter.retryAfterMs(key);
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      reply.header('retry-after', seconds);
      throw new NexusError('RATE_LIMITED', `Too many requests; retry in ${seconds} s`);
    }
    limiter.record(key);
  };

  const requireMail = () => {
    if (!lifecycle.canSend())
      throw new NexusError(
        'CONFLICT',
        'This hub cannot send email. Ask the hub\u2019s owner for help',
      );
  };

  /** A username, or else a verified address. */
  const sendReset = (identifier: string) => {
    const user =
      (identifier.includes('@') ? repos.users.findByEmail(identifier.toLowerCase()) : undefined) ??
      repos.users.findByUsername(identifier);
    if (user?.status !== 'active' || !user.email) return;
    if (resets.some((l) => l.retryAfterMs(user.id) > 0)) return;
    for (const l of resets) l.record(user.id);
    lifecycle.mailForgotLink(user);
  };

  const accepted = (reply: FastifyReply) => reply.code(202).send({});

  return {
    stop() {
      stopped = true;
    },

    publicRoutes(scope: FastifyInstance) {
      route(
        scope,
        'forgotPassword',
        async (req, reply) => {
          const { identifier } = req.body as ForgotPasswordRequest;
          requireMail();
          for (const l of askers) take(l, clientIp(req), reply);
          void accepted(reply);
          // After the answer, so that its timing says nothing about the account.
          setImmediate(() => {
            if (stopped) return;
            try {
              sendReset(identifier);
            } catch (err) {
              log.error({ err }, 'password reset request failed');
            }
          });
          return reply;
        },
        limited,
      );

      route(
        scope,
        'verifyEmail',
        async (req, reply) => {
          const { token } = req.body as AccountTokenRequest;
          const changed = repos.transaction(() => {
            const link = lifecycle.openLink(token, 'verify');
            const { user, email } = link;
            if (!email || email !== user.pendingEmail)
              throw new NexusError('GONE', 'This link has been used or has expired');
            const owner = repos.users.findByEmail(email);
            if (owner && owner.id !== user.id)
              throw new NexusError('CONFLICT', 'Another account already uses this email address');
            // A linked Google account always has the account's address (F-3).
            const google = repos.googleIdentities.findByUser(user.id);
            if (google && google.email !== email) {
              if (!user.passwordHash)
                throw new NexusError(
                  'CONFLICT',
                  'This account signs in with a Google account of another address',
                );
              repos.googleIdentities.unlink(user.id);
              lifecycle.record('google.unlinked', user);
            }
            link.use();
            repos.users.setEmail(user.id, email);
            // Online, confirming the first address turns 48 hours into the usual 7 days.
            if (ctx.deps.config.hosted && user.email === undefined)
              repos.users.extendUnused(
                user.id,
                new Date(clock.now().getTime() + UNUSED_ACCOUNT_TTL_MS).toISOString(),
              );
            repos.users.setPendingEmail(user.id, undefined);
            repos.accountTokens.deleteForUser(user.id, 'reset'); // sent to the old address
            return user; // as it was, with the address that is now replaced
          });
          lifecycle.record('account.email_verified', changed);
          // openLink read the account before the change: `email` is still the old one.
          if (changed.email && changed.email !== repos.users.get(changed.id)?.email)
            lifecycle.emailReplaced(changed, changed.email);
          return reply.code(204).send();
        },
        limited,
      );
    },

    routes(scope: FastifyInstance) {
      route(scope, 'setEmail', async (req, reply) => {
        const { id } = ctx.requireCtx(req).user;
        const body = req.body as SetEmailRequest;
        requireMail();
        take(confirmations, clientIp(req), reply);
        lifecycle.takeEmailAsk(clientIp(req), reply);
        const { passwordHash } = repos.users.get(id)!;
        // A stolen session alone must not add or move the address that can reset the password.
        if (!passwordHash)
          throw new NexusError(
            'CONFLICT',
            'Your account has no password yet. Use \u201cForgot password?\u201d to set one, then change your email',
          );
        if (body.currentPassword === undefined)
          throw new NexusError('VALIDATION_FAILED', 'Enter your current password', {
            field: 'currentPassword',
          });
        const right = await verifyPassword(passwordHash, body.currentPassword);
        const email = body.email.toLowerCase();
        const user = repos.users.get(id)!;
        // Also when it was changed while this one was being checked.
        if (!right || user.passwordHash !== passwordHash)
          throw new NexusError('FORBIDDEN', 'Current password is wrong');
        if (user.email === email) {
          repos.users.setPendingEmail(id, undefined);
          repos.accountTokens.deleteForUser(id, 'verify');
          return accepted(reply);
        }
        take(emails, id, reply);
        lifecycle.startVerification(user, email);
        return accepted(reply);
      });

      route(scope, 'resendEmailVerification', async (req, reply) => {
        const { id } = ctx.requireCtx(req).user;
        requireMail();
        lifecycle.takeEmailAsk(clientIp(req), reply);
        const user = repos.users.get(id)!;
        if (!user.pendingEmail)
          throw new NexusError('CONFLICT', 'No email address is waiting to be confirmed');
        take(emails, user.id, reply);
        lifecycle.startVerification(user, user.pendingEmail);
        return accepted(reply);
      });
    },
  };
}
