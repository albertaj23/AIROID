/**
 * Authentication module (BE-002; FR-AUTH-01…04, NFR-SEC-01/02/05, ADR-0003).
 *
 *   const auth = createAuthModule(deps);
 *   public scope: auth.publicRoutes (login, rate-limited 10/min per IP)
 *   protected scope: scope.addHook('onRequest', auth.requireAuth); auth.routes (logout, me)
 *
 * Web clients get an HttpOnly `nexus_session` cookie; Android clients get a Bearer token in the
 * login response. Only the sha256 of a token is stored. Sessions slide: each use (at most once a
 * minute) pushes the expiry 30 days out.
 *
 * Only `active` accounts can sign in or keep a session (ADR-0014). Join links, password reset and
 * Google sign-in are in join.ts; mail and Google settings are read from the environment.
 */
import type { FastifyReply, FastifyRequest, onRequestAsyncHookHandler } from 'fastify';
import {
  SESSION_COOKIE,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type User,
} from '@nexus/contracts';
import { createMailer, mailSettings, type Mailer, type MailerDeps } from '../mail/index.js';
import type { TimerHandle } from '../../core/clock.js';
import { NexusError } from '../../core/errors.js';
import type { SessionRecord, UserRecord } from '../../core/repositories.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import { route } from '../../server/http.js';
import { createAccess } from '../access/index.js';
import { joinHome } from '../tenancy/index.js';
import { createAccounts } from './accounts.js';
import { createJoin } from './join.js';
import { createLifecycle, publicUser } from './lifecycle.js';
import { createGoogleClient, googleSettings } from './oidc.js';
import {
  generateToken,
  hashPassword,
  hashToken,
  passwordProblem,
  verifyPassword,
} from './crypto.js';
import { STATE_CHANGING_METHODS, originMatchesHost } from './origin.js';
import {
  SESSION_TTL_MS,
  SWEEP_INTERVAL_MS,
  expiresAtFrom,
  isSessionActive,
  needsTouch,
} from './session.js';

export {
  MIN_PASSWORD_LENGTH,
  generateToken,
  hashPassword,
  hashToken,
  passwordProblem,
  verifyPassword,
} from './crypto.js';
export { SESSION_TTL_MS } from './session.js';
export { originMatchesHost } from './origin.js';

/** Who is calling. Set on every request that passed requireAuth. */
export interface AuthContext {
  user: User;
  session: SessionRecord;
  /** How the token arrived: the cookie (web) or the Authorization header (android). */
  via: 'cookie' | 'bearer';
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth module's requireAuth hook; undefined on public routes. */
    auth?: AuthContext;
  }
}

export interface AuthCollaborators {
  /** Environment for bootstrap, mail and Google settings. Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /** URLs the hub is reachable at; the first is the link base unless NEXUS_PUBLIC_URL is set. */
  hubUrls?: () => string[];
  /** The port the hub listens on. Default: config.port. */
  port?: () => number;
  /** Test seams. */
  mail?: Pick<MailerDeps, 'attempt' | 'retryDelaysMs'>;
  fetch?: typeof fetch;
}

export interface AuthServices {
  /** Resolves a raw session token (cookie value or Bearer token); throws UNAUTHENTICATED. */
  authenticateToken(token: string, via: AuthContext['via']): AuthContext;
  /** First-run setup code while no account exists (ADR-0008), for the startup printout only. */
  setupCode(): string | undefined;
  mailer: Mailer;
}

export type AuthModule = NexusModule & {
  requireAuth: onRequestAsyncHookHandler;
  services: AuthServices;
};

const INVALID_LOGIN = 'Invalid username or password';
const LOGIN_RATE_LIMIT = { max: 10, timeWindow: 60_000 };

/** NEXUS_PUBLIC_URL without a trailing slash; only http(s). */
function publicUrl(env: NodeJS.ProcessEnv): string | undefined {
  const raw = env.NEXUS_PUBLIC_URL?.trim();
  if (!raw) return undefined;
  if (!/^https?:\/\/[^/\s?#]+[^\s?#]*$/i.test(raw))
    throw new Error('NEXUS_PUBLIC_URL must be an http or https URL');
  return raw.replace(/\/+$/, '');
}
const sessionInfo = (s: SessionRecord) => ({
  id: s.id,
  clientType: s.clientType,
  expiresAt: s.expiresAt,
});
const unauthenticated = (message = 'Authentication required') =>
  new NexusError('UNAUTHENTICATED', message);

function bearerToken(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (!h) return undefined;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
  if (!m) throw unauthenticated('Malformed Authorization header');
  return m[1];
}

const cookieOptions = (maxAgeMs: number) => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/',
  maxAge: Math.floor(maxAgeMs / 1000),
});

export function createAuthModule(deps: ModuleDeps, collab: AuthCollaborators = {}): AuthModule {
  const { repos, clock, ids, log, bus } = deps;
  // Verified for unknown usernames so both failure paths cost one argon2 verify (timing).
  let dummyHash: Promise<string> | undefined;
  const getDummyHash = () => (dummyHash ??= hashPassword(generateToken()));
  let sweepTimer: TimerHandle | undefined;
  const env = collab.env ?? process.env;
  const access = createAccess(repos);
  const port = collab.port ?? (() => deps.config.port);
  const fixedUrl = publicUrl(env);
  const mailer = createMailer(mailSettings(env), {
    dataDir: deps.config.dataDir,
    log,
    clock,
    ...collab.mail,
  });
  const lifecycle = createLifecycle(deps, {
    mailer,
    linkBase: () => fixedUrl ?? collab.hubUrls?.()[0] ?? `http://localhost:${port()}`,
  });
  const settings = googleSettings(env, log);
  const google = settings && {
    settings,
    client: createGoogleClient(settings, clock, collab.fetch),
  };

  /** Resolves a token to its session; `touched` is true when the expiry was just extended. */
  const resolve = (token: string, via: AuthContext['via']) => {
    const session = repos.sessions.findByTokenHash(hashToken(token));
    const now = clock.now();
    if (!session || !isSessionActive(session, now))
      throw unauthenticated('Session expired or invalid');
    const user = repos.users.get(session.userId);
    if (user?.status !== 'active') throw unauthenticated('Session expired or invalid');
    const touched = needsTouch(session, now);
    if (touched) {
      session.lastSeenAt = now.toISOString();
      session.expiresAt = expiresAtFrom(now);
      repos.sessions.touch(session.id, session.lastSeenAt, session.expiresAt);
    }
    const ctx: AuthContext = { user: publicUser(user), session, via };
    return { ctx, touched };
  };
  const authenticateToken = (token: string, via: AuthContext['via']) => resolve(token, via).ctx;

  const requireAuth: onRequestAsyncHookHandler = async (req, reply) => {
    const bearer = bearerToken(req);
    const token = bearer ?? req.cookies[SESSION_COOKIE];
    if (!token) throw unauthenticated();
    const via = bearer ? 'bearer' : 'cookie';
    // CSRF: a cookie rides along with cross-site requests, a Bearer header never does. Checked
    // before the session is resolved, so a refused request does not extend the session either.
    const origin = req.headers.origin;
    if (
      via === 'cookie' &&
      STATE_CHANGING_METHODS.has(req.method) &&
      // ADR-0003: cookie writes must carry a matching Origin (browsers always send it on
      // same-origin POST/PATCH/PUT/DELETE); a missing Origin is refused too (HAR-001 #2).
      (origin === undefined || !originMatchesHost(origin, req.headers.host, req.protocol))
    )
      throw new NexusError('FORBIDDEN', 'Cross-origin request refused');
    // A Bearer client (Android) need not send an Origin, but one it sends must match, as on the
    // WebSocket upgrade (API_GUIDE, TST-003-F1).
    if (
      via === 'bearer' &&
      origin !== undefined &&
      !originMatchesHost(origin, req.headers.host, req.protocol)
    )
      throw new NexusError('FORBIDDEN', 'Cross-origin request refused');
    const { ctx, touched } = resolve(token, via);
    // Keep the browser cookie's lifetime in step with the sliding server-side expiry.
    if (via === 'cookie' && touched)
      reply.setCookie(SESSION_COOKIE, token, cookieOptions(SESSION_TTL_MS));
    req.auth = ctx;
  };

  /** New session for `user`: the web gets the cookie, Android the token (ADR-0003). */
  const issueSession = (
    reply: FastifyReply,
    user: UserRecord,
    clientType: 'web' | 'android',
  ): LoginResponse => {
    const token = generateToken();
    const now = clock.now();
    const session: SessionRecord = {
      id: ids.next('session'),
      userId: user.id,
      tokenHash: hashToken(token),
      clientType,
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: expiresAtFrom(now),
    };
    repos.sessions.create(session);
    log.info({ userId: user.id, sessionId: session.id, clientType }, 'login');
    const res: LoginResponse = { user: publicUser(user), session: sessionInfo(session) };
    if (clientType === 'web') {
      reply.setCookie(SESSION_COOKIE, token, cookieOptions(SESSION_TTL_MS));
      return res;
    }
    return { ...res, token };
  };

  /** Revokes and tells the WebSocket hub, so those sockets close at once (CCR-BE-008-1). */
  const revokeSessions = (list: SessionRecord[]): number => {
    const at = clock.nowIso();
    let n = 0;
    for (const s of list) {
      if (!repos.sessions.revoke(s.id, at)) continue;
      n++;
      bus.publish({ type: 'session.revoked', sessionId: s.id, at });
    }
    return n;
  };

  const login = async (req: FastifyRequest, reply: FastifyReply): Promise<LoginResponse> => {
    const body = req.body as LoginRequest;
    const user = repos.users.findByUsername(body.username);
    // An account without a password (invited, Google-only) costs the same as an unknown one.
    const ok = await verifyPassword(user?.passwordHash || (await getDummyHash()), body.password);
    if (!user?.passwordHash || user.status !== 'active' || !ok) {
      log.info({ clientType: body.clientType }, 'login failed');
      throw unauthenticated(INVALID_LOGIN);
    }
    return issueSession(reply, user, body.clientType);
  };

  const requireCtx = (req: FastifyRequest): AuthContext => {
    if (!req.auth) throw unauthenticated();
    return req.auth;
  };

  const accounts = createAccounts({
    deps,
    lifecycle,
    googleConfig: () =>
      settings && { clientId: settings.clientId, web: settings.clientSecret !== undefined },
    issueSession,
    revokeSessions,
    requireCtx,
    rateLimit: LOGIN_RATE_LIMIT,
  });
  const join = createJoin({
    deps,
    lifecycle,
    google,
    port,
    issueSession,
    revokeSessions,
    requireCtx,
    rateLimit: LOGIN_RATE_LIMIT,
  });

  /** N5: accounts that signed up and were never used. Their sessions and sockets end too. */
  const removeUnused = () => {
    const now = clock.nowIso();
    for (const user of repos.users.listUnused(now)) {
      const open = repos.sessions.listForUser(user.id).filter((s) => !s.revokedAt);
      if (!repos.users.deleteUnused(user.id, now)) continue;
      for (const s of open) bus.publish({ type: 'session.revoked', sessionId: s.id, at: now });
      lifecycle.record('account.deleted', user);
    }
  };

  const sweep = () => {
    try {
      removeUnused();
      const n = repos.sessions.deleteExpired(clock.nowIso());
      if (n > 0) log.info({ removed: n }, 'expired sessions removed');
      const { eventRetentionDays, eventRetentionMaxRows } = deps.config;
      repos.accountEvents.prune(
        new Date(clock.now().getTime() - eventRetentionDays * 86_400_000).toISOString(),
        eventRetentionMaxRows,
      );
    } catch (err) {
      log.error({ err }, 'session sweep failed');
    }
    sweepTimer = clock.setTimeout(sweep, SWEEP_INTERVAL_MS);
  };

  const bootstrap = async () => {
    const username = env.NEXUS_BOOTSTRAP_USER?.trim();
    const password = env.NEXUS_BOOTSTRAP_PASSWORD;
    if (!username || !password || repos.users.count() > 0) return;
    const problem = passwordProblem(password);
    if (problem) throw new Error(`NEXUS_BOOTSTRAP_PASSWORD rejected: ${problem}`);
    if (username.length > 64) throw new Error('NEXUS_BOOTSTRAP_USER must be 1-64 characters');
    const passwordHash = await hashPassword(password);
    const user = repos.transaction(() => {
      const created = repos.users.create({
        id: ids.next('user'),
        username,
        passwordHash,
        at: clock.nowIso(),
      });
      joinHome(deps, created.id);
      return created;
    });
    log.info({ userId: user.id, username }, 'bootstrap admin created');
  };

  return {
    name: 'auth',
    requireAuth,
    services: { authenticateToken, setupCode: accounts.setupCode, mailer },
    publicRoutes: (scope) => {
      route(scope, 'login', login, { config: { rateLimit: LOGIN_RATE_LIMIT } });
      accounts.publicRoutes(scope);
      join.publicRoutes(scope);
    },
    routes: (scope) => {
      route(scope, 'logout', async (req, reply) => {
        const { session } = requireCtx(req);
        const at = clock.nowIso();
        repos.sessions.revoke(session.id, at);
        log.info({ sessionId: session.id }, 'logout');
        bus.publish({ type: 'session.revoked', sessionId: session.id, at });
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.code(204).send();
      });
      route(scope, 'getMe', async (req): Promise<MeResponse> => {
        const ctx = requireCtx(req);
        const { user, session } = ctx;
        const identity = repos.googleIdentities.findByUser(user.id);
        const hasPassword = !!repos.users.get(user.id)?.passwordHash;
        return {
          user,
          session: sessionInfo(session),
          google: {
            configured: !!google,
            linked: !!identity,
            ...(identity ? { email: identity.email } : {}),
            hasPassword,
          },
          access: access.accessOf(ctx),
        };
      });
      accounts.routes(scope);
      join.routes(scope);
    },
    start: async () => {
      await bootstrap();
      accounts.start();
      lifecycle.failStaleMail();
      await getDummyHash(); // so the first unknown-user login costs the same as any other
      sweep();
    },
    stop: async () => {
      if (sweepTimer !== undefined) clock.clearTimeout(sweepTimer);
      sweepTimer = undefined;
      mailer.close();
    },
  };
}
