/**
 * Public join and password-reset routes, and Google sign-in (ADR-0014). Every route here is rate
 * limited. Link tokens arrive in request bodies (or the signed state cookie), never in API URLs.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  API_PREFIX,
  type AccountTokenInfo,
  type AccountTokenRequest,
  type CompleteJoinRequest,
  type CompletePasswordResetRequest,
  type GoogleTokenRequest,
  type LinkGoogleRequest,
  type LinkGoogleResponse,
  type LoginResponse,
} from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { SessionRecord, UserRecord } from '../../core/repositories.js';
import type { ModuleDeps } from '../../server/deps.js';
import { hostNameOf, route } from '../../server/http.js';
import { hashPassword, passwordProblem, verifyPassword } from './crypto.js';
import type { Lifecycle } from './lifecycle.js';
import {
  InvalidIdToken,
  STATE_COOKIE,
  STATE_TTL_MS,
  createStateSigner,
  randomValue,
  type GoogleClient,
  type GoogleProfile,
  type GoogleSettings,
  type OAuthState,
} from './oidc.js';
import { isSessionActive } from './session.js';

export const NOT_INVITED = 'Ask an admin to invite this email';
const COOKIE_PATH = `${API_PREFIX}/auth/google`;

export interface JoinContext {
  deps: ModuleDeps;
  lifecycle: Lifecycle;
  google: { settings: GoogleSettings; client: GoogleClient } | undefined;
  /** The port the hub listens on (the redirect URI is http://localhost:<port>/…). */
  port: () => number;
  issueSession(reply: FastifyReply, user: UserRecord, clientType: 'web' | 'android'): LoginResponse;
  revokeSessions(sessions: SessionRecord[]): number;
  requireCtx(req: FastifyRequest): { user: { id: string }; session: SessionRecord };
  rateLimit: { max: number; timeWindow: number };
}

/** Why a redirect sign-in failed, as the web app's `google_error` query value. */
class FlowError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export function createJoin(ctx: JoinContext) {
  const { repos, clock, log } = ctx.deps;
  const { lifecycle } = ctx;
  const signer = createStateSigner();
  const limited = { config: { rateLimit: ctx.rateLimit } };

  const requireGoogle = () => {
    if (!ctx.google)
      throw new NexusError('CONFLICT', 'Google sign-in is not configured on this hub');
    return ctx.google;
  };

  /** Verifies an ID token; a bad one answers with `status`. */
  const profileOf = async (
    idToken: string,
    status: 'UNAUTHENTICATED' | 'FORBIDDEN',
  ): Promise<GoogleProfile> => {
    try {
      return await requireGoogle().client.verify(idToken);
    } catch (err) {
      if (err instanceof InvalidIdToken)
        throw new NexusError(status, 'The Google sign-in could not be verified');
      throw err;
    }
  };

  const checkPassword = (password: string) => {
    const problem = passwordProblem(password);
    if (problem) throw new NexusError('VALIDATION_FAILED', problem, { field: 'password' });
  };

  /** Sign in with a linked identity. There is no sign-up by Google. */
  const linkedUser = (profile: GoogleProfile): UserRecord => {
    const identity = repos.googleIdentities.findBySub(profile.sub);
    const user = identity && repos.users.get(identity.userId);
    if (!user) throw new NexusError('FORBIDDEN', NOT_INVITED);
    if (user.status !== 'active') throw new NexusError('FORBIDDEN', 'This account is disabled');
    return user;
  };

  /** Finishes an invitation with a password hash or a Google identity. */
  const activate = (token: string, how: { passwordHash: string } | { google: GoogleProfile }) => {
    const user = repos.transaction(() => {
      const invite = lifecycle.openLink(token, 'invite');
      const id = invite.user.id;
      if ('google' in how) {
        if (how.google.email !== invite.user.email)
          throw new NexusError(
            'FORBIDDEN',
            'This Google account’s email is not the one that was invited',
          );
        repos.googleIdentities.link({
          sub: how.google.sub,
          userId: id,
          email: how.google.email,
          linkedAt: clock.nowIso(),
        });
      }
      invite.use();
      if ('passwordHash' in how) repos.users.setPasswordHash(id, how.passwordHash);
      return repos.users.setStatus(id, 'active')!;
    });
    lifecycle.record('account.joined', user);
    if ('google' in how) lifecycle.record('google.linked', user);
    return user;
  };

  /**
   * R-1 (docs/security/WAVE6_THREAT_MODEL.md): a stolen session alone must not be able to add a
   * Google sign-in that outlives a password change. A Google-only account has no password; it
   * always has an email, and `link` only accepts a Google account with that email.
   */
  const reauthenticate = async (user: UserRecord, currentPassword: string | undefined) => {
    if (!user.passwordHash) return;
    if (currentPassword === undefined)
      throw new NexusError(
        'VALIDATION_FAILED',
        'Enter your current password to link a Google account',
        { field: 'currentPassword' },
      );
    if (!(await verifyPassword(user.passwordHash, currentPassword)))
      throw new NexusError('FORBIDDEN', 'Current password is wrong');
  };

  const link = (user: UserRecord, profile: GoogleProfile) => {
    if (user.email !== undefined && user.email !== profile.email)
      throw new NexusError(
        'FORBIDDEN',
        'This Google account’s email is not the email of your account',
      );
    const existing = repos.googleIdentities.findByUser(user.id);
    if (existing?.sub === profile.sub) return;
    repos.googleIdentities.link({
      sub: profile.sub,
      userId: user.id,
      email: profile.email,
      linkedAt: clock.nowIso(),
    });
    lifecycle.record('google.linked', user);
  };

  // ---------------------------------------------------------------- web redirect flow

  const webEnabled = () => !!ctx.google?.settings.clientSecret;
  const redirectUri = () => `http://localhost:${ctx.port()}${COOKIE_PATH}/callback`;

  /** Sets the state cookie and returns Google's authorization URL. */
  const begin = (reply: FastifyReply, extra: Pick<OAuthState, 'joinToken' | 'link'>) => {
    const state: OAuthState = {
      state: randomValue(),
      nonce: randomValue(),
      verifier: randomValue(),
      expiresAt: clock.now().getTime() + STATE_TTL_MS,
      ...extra,
    };
    reply.setCookie(STATE_COOKIE, signer.seal(state), {
      httpOnly: true,
      sameSite: 'lax',
      path: COOKIE_PATH,
      maxAge: STATE_TTL_MS / 1000,
    });
    return requireGoogle().client.authorizationUrl({ ...state, redirectUri: redirectUri() });
  };

  const redirect = (reply: FastifyReply, to: string) =>
    reply.code(302).header('location', to).send();
  const failed = (reply: FastifyReply, reason: string, page = '/login') =>
    redirect(reply, `${page}?google_error=${reason}`);

  const finish = async (reply: FastifyReply, saved: OAuthState, code: string) => {
    const { client } = requireGoogle();
    const idToken = await client.exchangeCode(code, saved.verifier, redirectUri());
    const profile = await client.verify(idToken);
    if (profile.nonce !== saved.nonce) throw new FlowError('failed');
    if (saved.link) {
      const session = repos.sessions.get(saved.link.sessionId);
      const user = repos.users.get(saved.link.userId);
      if (!session || !isSessionActive(session, clock.now()) || user?.status !== 'active')
        throw new FlowError('signed_out');
      link(user, profile);
      return redirect(reply, '/?google=linked');
    }
    const user = saved.joinToken
      ? activate(saved.joinToken, { google: profile })
      : linkedUser(profile);
    ctx.issueSession(reply, user, 'web');
    return redirect(reply, '/');
  };

  const reasonOf = (err: unknown): string => {
    if (err instanceof FlowError) return err.reason;
    if (err instanceof NexusError) {
      if (err.code === 'GONE') return 'join_invalid';
      if (err.code === 'FORBIDDEN') {
        if (err.message === NOT_INVITED) return 'not_invited';
        return err.message.includes('disabled') ? 'disabled' : 'email_mismatch';
      }
      if (err.code === 'CONFLICT') return 'already_linked';
    }
    if (!(err instanceof InvalidIdToken) && !(err instanceof NexusError))
      log.error({ err }, 'google sign-in failed');
    return 'failed';
  };

  return {
    webEnabled,

    publicRoutes(scope: FastifyInstance) {
      for (const [op, kind] of [
        ['getJoinInfo', 'invite'],
        ['getPasswordReset', 'reset'],
      ] as const)
        route(
          scope,
          op,
          async (req): Promise<AccountTokenInfo> => {
            const { token } = req.body as AccountTokenRequest;
            const { user, expiresAt } = lifecycle.openLink(token, kind);
            return { name: user.username, email: user.email!, expiresAt };
          },
          limited,
        );

      route(
        scope,
        'completeJoin',
        async (req, reply) => {
          const body = req.body as CompleteJoinRequest;
          lifecycle.openLink(body.token, 'invite'); // fail before the expensive part
          let user: UserRecord;
          if ('google' in body) {
            const profile = await profileOf(body.google.idToken, 'FORBIDDEN');
            user = activate(body.token, { google: profile });
          } else {
            checkPassword(body.password);
            const passwordHash = await hashPassword(body.password);
            user = activate(body.token, { passwordHash });
          }
          return ctx.issueSession(reply, user, body.clientType);
        },
        limited,
      );

      route(
        scope,
        'completePasswordReset',
        async (req, reply) => {
          const body = req.body as CompletePasswordResetRequest;
          lifecycle.openLink(body.token, 'reset');
          checkPassword(body.password);
          const passwordHash = await hashPassword(body.password);
          const user = repos.transaction(() => {
            const reset = lifecycle.openLink(body.token, 'reset');
            reset.use();
            repos.users.setPasswordHash(reset.user.id, passwordHash);
            return reset.user;
          });
          ctx.revokeSessions(repos.sessions.listForUser(user.id));
          lifecycle.record('password.reset', user);
          return reply.code(204).send();
        },
        limited,
      );

      route(
        scope,
        'googleSignIn',
        async (req, reply) => {
          const body = req.body as GoogleTokenRequest;
          const user = linkedUser(await profileOf(body.idToken, 'UNAUTHENTICATED'));
          return ctx.issueSession(reply, user, body.clientType);
        },
        limited,
      );

      route(
        scope,
        'startGoogleSignIn',
        async (req, reply) => {
          if (!webEnabled()) return failed(reply, 'not_configured');
          const { join } = req.query as { join?: string };
          const host = hostNameOf(req.headers.host);
          if (host !== 'localhost') {
            // Google only redirects to localhost, and the state cookie has to be on that host.
            if (host !== '127.0.0.1' && host !== '::1') return failed(reply, 'localhost_only');
            const query = join ? `?join=${encodeURIComponent(join)}` : '';
            return redirect(reply, `http://localhost:${ctx.port()}${COOKIE_PATH}/start${query}`);
          }
          if (join) {
            try {
              lifecycle.openLink(join, 'invite');
            } catch {
              return failed(reply, 'join_invalid');
            }
          }
          return redirect(reply, begin(reply, join ? { joinToken: join } : {}));
        },
        limited,
      );

      route(
        scope,
        'completeGoogleSignIn',
        async (req, reply) => {
          const q = req.query as { code?: string; state?: string; error?: string };
          const saved = signer.open(req.cookies[STATE_COOKIE], clock.now().getTime());
          reply.clearCookie(STATE_COOKIE, { path: COOKIE_PATH });
          if (!saved || !webEnabled() || q.state !== saved.state) return failed(reply, 'state');
          const page = saved.link ? '/' : '/login';
          if (q.error || !q.code) return failed(reply, 'cancelled', page);
          try {
            return await finish(reply, saved, q.code);
          } catch (err) {
            const reason = reasonOf(err);
            log.info({ reason }, 'google sign-in refused');
            return failed(reply, reason, page);
          }
        },
        limited,
      );
    },

    routes(scope: FastifyInstance) {
      route(
        scope,
        'linkGoogle',
        async (req, reply): Promise<LinkGoogleResponse> => {
          const { user, session } = ctx.requireCtx(req);
          const { idToken, currentPassword } = req.body as LinkGoogleRequest;
          requireGoogle();
          await reauthenticate(repos.users.get(user.id)!, currentPassword);
          if (idToken !== undefined) {
            const profile = await profileOf(idToken, 'FORBIDDEN');
            link(repos.users.get(user.id)!, profile);
            return { linked: true };
          }
          if (!webEnabled() || hostNameOf(req.headers.host) !== 'localhost')
            throw new NexusError(
              'CONFLICT',
              `Open the hub at http://localhost:${ctx.port()} to link a Google account`,
            );
          const authorizationUrl = begin(reply, {
            link: { userId: user.id, sessionId: session.id },
          });
          return { linked: !!repos.googleIdentities.findByUser(user.id), authorizationUrl };
        },
        limited,
      );

      route(scope, 'unlinkGoogle', async (req, reply) => {
        const user = repos.users.get(ctx.requireCtx(req).user.id)!;
        if (repos.googleIdentities.findByUser(user.id)) {
          if (!user.passwordHash)
            throw new NexusError(
              'CONFLICT',
              'This account has no password; without Google it could not sign in',
            );
          repos.googleIdentities.unlink(user.id);
          lifecycle.record('google.unlinked', user);
        }
        return reply.code(204).send();
      });
    },
  };
}
