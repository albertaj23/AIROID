/**
 * Sign-up with Google (ADR-0019, WAVE8_PLAN §5.4). An unknown Google account gets a sealed
 * 10-minute ticket: the web keeps it in an httpOnly cookie, Android gets it in the response.
 * Choosing a username then creates a member account, under the same rules as normal sign-up.
 *
 *   public: POST /auth/google/signup/info, POST /auth/google/signup
 *
 * An email that already has an account is never linked or offered (D5).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  Email,
  type GoogleSignupInfoRequest,
  type GoogleSignupOffer,
  type GoogleSignupRequest,
  type LoginResponse,
} from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { UserRecord } from '../../core/repositories.js';
import type { ModuleDeps } from '../../server/deps.js';
import { route } from '../../server/http.js';
import type { SignupRules } from './accounts.js';
import { hashPassword } from './crypto.js';
import type { Lifecycle } from './lifecycle.js';
import {
  GOOGLE_COOKIE_PATH,
  SIGNUP_COOKIE,
  createSigner,
  randomValue,
  type GoogleProfile,
} from './oidc.js';
import { originAllowed } from './origin.js';
import { passwordProblem } from './passwords.js';

export const TICKET_TTL_MS = 10 * 60_000;

interface Ticket {
  /** One ticket makes one account, even if that account is gone again. */
  id: string;
  sub: string;
  email: string;
  expiresAt: number;
}

const gone = () =>
  new NexusError(
    'GONE',
    'This Google sign-up has expired or was already used. Start again with Google',
  );

/** The email name made into a free username. */
function suggestUsername(email: string, names: Set<string>): string {
  const base =
    email
      .slice(0, email.lastIndexOf('@'))
      .replace(/[^A-Za-z0-9._-]/g, '')
      .slice(0, 64) || 'user';
  let name = base;
  for (let n = 2; names.has(name.toLowerCase()); n++)
    name = `${base.slice(0, 64 - String(n).length)}${n}`;
  return name;
}

export interface GoogleSignupContext {
  deps: ModuleDeps;
  lifecycle: Lifecycle;
  rules: SignupRules;
  issueSession(reply: FastifyReply, user: UserRecord, clientType: 'web' | 'android'): LoginResponse;
  rateLimit: { max: number; timeWindow: number };
}

export function createGoogleSignup(ctx: GoogleSignupContext) {
  const { repos, clock } = ctx.deps;
  const { lifecycle, rules } = ctx;
  // Its own random key: a ticket is no state cookie, and a state cookie no ticket.
  const signer = createSigner<Ticket>();
  /** Ids of tickets that made an account, until they would have expired anyway. */
  const used = new Map<string, number>();

  const requireEmailFree = (email: string) => {
    if (repos.users.findByEmail(email))
      throw new NexusError(
        'CONFLICT',
        'You already have an account with this email. Sign in, then link Google.',
        { reason: 'email_in_use' },
      );
  };

  const describe = (ticket: Ticket): GoogleSignupOffer => ({
    email: ticket.email,
    suggestedUsername: suggestUsername(
      ticket.email,
      new Set(repos.users.list().map((u) => u.username.toLowerCase())),
    ),
    expiresAt: new Date(ticket.expiresAt).toISOString(),
  });

  /** A ticket that can still make an account. */
  const open = (sealed: string | undefined): Ticket => {
    const ticket = signer.open(sealed, clock.now().getTime());
    if (!ticket || used.has(ticket.id) || repos.googleIdentities.findBySub(ticket.sub))
      throw gone();
    return ticket;
  };

  return {
    /** For an unknown Google account. Throws when it may not sign up. */
    offer(
      reply: FastifyReply,
      profile: GoogleProfile,
      clientType: 'web' | 'android',
    ): GoogleSignupOffer {
      rules.requireOpen();
      requireEmailFree(profile.email);
      // Stored addresses are shown under the contract's rule, which is narrower than Google's.
      if (!Email.safeParse(profile.email).success)
        throw new NexusError(
          'CONFLICT',
          'This Google account’s email address cannot be used here',
          {
            reason: 'email_unusable',
          },
        );
      const ticket: Ticket = {
        id: randomValue(),
        sub: profile.sub,
        email: profile.email,
        expiresAt: clock.now().getTime() + TICKET_TTL_MS,
      };
      const sealed = signer.seal(ticket);
      if (clientType === 'android') return { ticket: sealed, ...describe(ticket) };
      reply.setCookie(SIGNUP_COOKIE, sealed, {
        httpOnly: true,
        sameSite: 'lax',
        path: GOOGLE_COOKIE_PATH,
        maxAge: TICKET_TTL_MS / 1000,
        ...(ctx.deps.config.hosted ? { secure: true } : {}),
      });
      return describe(ticket);
    },

    publicRoutes(scope: FastifyInstance) {
      route(
        scope,
        'getGoogleSignup',
        async (req): Promise<GoogleSignupOffer> => {
          const body = req.body as GoogleSignupInfoRequest;
          return describe(open(body.ticket ?? req.cookies[SIGNUP_COOKIE]));
        },
        { config: { rateLimit: ctx.rateLimit } },
      );

      // No route limit of its own: it shares normal sign-up's per-address limiter.
      route(scope, 'completeGoogleSignup', async (req: FastifyRequest, reply) => {
        const body = req.body as GoogleSignupRequest;
        const web = body.clientType === 'web';
        // As for every write that a cookie authorises (ADR-0003), and before it counts.
        const { origin } = req.headers;
        if (web && (origin === undefined || !originAllowed(origin, req, ctx.deps.config.hosted)))
          throw new NexusError('FORBIDDEN', 'Cross-origin request refused');
        rules.take(req, reply);
        const sealed = web ? req.cookies[SIGNUP_COOKIE] : body.ticket;
        const { username, password } = body;
        /** Asked before hashing, and again inside the transaction. */
        const check = () => {
          const ticket = open(sealed);
          rules.require(username);
          requireEmailFree(ticket.email);
          return ticket;
        };
        const { email } = check();
        let passwordHash = '';
        if (password !== undefined) {
          const problem = passwordProblem(password, { username, email });
          if (problem) throw new NexusError('VALIDATION_FAILED', problem, { field: 'password' });
          passwordHash = await hashPassword(password);
        }
        const user = repos.transaction(() => {
          const ticket = check();
          const created = rules.createMember({ username, passwordHash, email: ticket.email });
          // A new account is as unused as any other: it keeps its expiry (F-4).
          repos.googleIdentities.link(
            {
              sub: ticket.sub,
              userId: created.id,
              email: ticket.email,
              linkedAt: clock.nowIso(),
            },
            { keepUnused: true },
          );
          return created;
        });
        const now = clock.now().getTime();
        for (const [id, expiresAt] of used) if (expiresAt <= now) used.delete(id);
        const spent = signer.read(sealed)!;
        used.set(spent.id, spent.expiresAt);
        lifecycle.record('account.created', user);
        lifecycle.record('google.linked', user);
        if (web)
          reply.clearCookie(SIGNUP_COOKIE, {
            path: GOOGLE_COOKIE_PATH,
            ...(ctx.deps.config.hosted ? { secure: true } : {}),
          });
        return ctx.issueSession(reply, user, body.clientType);
      });
    },
  };
}
export type GoogleSignup = ReturnType<typeof createGoogleSignup>;
