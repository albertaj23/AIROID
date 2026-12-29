/**
 * Accounts (ADR-0008, ADR-0014): first-run setup, own password and sessions, and user
 * management (email invitations, states, reset links). Registered by the auth
 * module; shares its session issuing and revocation.
 *
 *   public:    GET/POST /auth/setup   (setup rate-limited like login)
 *              POST /auth/signup      (10 an hour per address; ADR-0016)
 *   protected: POST /auth/password, GET /auth/sessions, DELETE /auth/sessions/:id,
 *              POST /auth/sessions/revoke-others, DELETE /auth/me (WAVE8_PLAN §5.5)
 *   admin:     /users…, /account-events   (a member gets 403)
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  AccountLink,
  ChangePasswordRequest,
  CreateUserRequest,
  DeleteAccountRequest,
  UpdateUserRequest,
  LoginResponse,
  SetupRequest,
  SetupStatus,
  SignupRequest,
  User,
  UserList,
} from '@nexus/contracts';
import { generateOneTimeCode, normaliseCode } from '../../core/codes.js';
import { NexusError } from '../../core/errors.js';
import {
  createAttemptLimiter,
  createBackoffLimiter,
  type AttemptLimiter,
} from '../../core/limiter.js';
import type { SessionRecord, UserRecord } from '../../core/repositories.js';
import type { ModuleDeps } from '../../server/deps.js';
import { foldSetupCode } from '../../server/config.js';
import { clientIp, route } from '../../server/http.js';
import { createAccess } from '../access/index.js';
import { joinHome } from '../tenancy/index.js';
import { hashPassword, verifyPassword } from './crypto.js';
import { passwordProblem, setPassword, type PasswordOwner } from './passwords.js';
import { LINK_TTL_MS, publicUser, type Lifecycle } from './lifecycle.js';
import { isSessionActive, sessionCookieName, sessionCookieOptions } from './session.js';
import { usernameTaken } from './usernames.js';

export { generateOneTimeCode, normaliseCode } from '../../core/codes.js';

const sameCode = (a: string, b: string): boolean => {
  const x = Buffer.from(normaliseCode(a));
  const y = Buffer.from(normaliseCode(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Online: setup codes checked, over all addresses together, before a wait (up to a minute). */
export const SETUP_TRIES_OVER_ALL = { free: 20, windowMs: 15 * 60_000, maxDelayMs: 60_000 };

/** Compared as digests, so that neither the length nor the content shows in the timing. */
const sameSetupCode = (typed: string, expected: string): boolean => {
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(foldSetupCode(typed)), digest(expected));
};

/** N5: sign-up attempts, successful or not, per address. */
export const SIGNUPS_PER_ADDRESS = { max: 10, windowMs: 60 * 60_000 };
/**
 * A signed-up account that is never used is removed after this long. Online, a password sign-up
 * whose address is not yet confirmed gets only as long as its link lives (LINK_TTL_MS).
 */
export const UNUSED_ACCOUNT_TTL_MS = 7 * 24 * 60 * 60_000;

/** Requests from the hub's own Mac (the peer address is loopback; trustProxy is off). */
export function isLoopbackPeer(req: FastifyRequest): boolean {
  const a = req.socket?.remoteAddress ?? '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a.startsWith('127.');
}

export interface AccountsContext {
  deps: ModuleDeps;
  lifecycle: Lifecycle;
  /** What clients need for Google sign-in, when it is configured. */
  googleConfig(): SetupStatus['google'];
  /** Creates a session for `user`, sets the web cookie, and returns the login response. */
  issueSession(reply: FastifyReply, user: UserRecord, clientType: 'web' | 'android'): LoginResponse;
  /** Revokes sessions and tells the WebSocket hub (session.revoked). Returns how many. */
  revokeSessions(sessions: SessionRecord[]): number;
  requireCtx(req: FastifyRequest): { user: User; session: SessionRecord };
  rateLimit: { max: number; timeWindow: number };
  forgetFailedSignIns(username: string): void;
  /** Throws unless `idToken` is a fresh one for the Google account linked to `userId`. */
  proveGoogle(userId: string, idToken: string): Promise<void>;
}

export type SignupRules = ReturnType<typeof createAccounts>['signupRules'];

export function createAccounts(ctx: AccountsContext) {
  const { repos, clock, ids, log, config } = ctx.deps;
  const { lifecycle } = ctx;
  const signups = createAttemptLimiter({ clock, ...SIGNUPS_PER_ADDRESS });
  // N10: changing a password verifies one, so it has the login rate limit.
  const passwordChanges = createAttemptLimiter({
    clock,
    max: ctx.rateLimit.max,
    windowMs: ctx.rateLimit.timeWindow,
  });
  /**
   * Counted in the handler, after the body is validated and before anything is hashed, on the
   * injected clock, per client address (`clientIp`).
   */
  const take = (limiter: AttemptLimiter, req: FastifyRequest, reply: FastifyReply) => {
    const address = clientIp(req);
    const wait = limiter.retryAfterMs(address);
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      reply.header('retry-after', seconds);
      throw new NexusError('RATE_LIMITED', `Too many requests; retry in ${seconds} s`);
    }
    limiter.record(address);
  };
  const access = createAccess(repos);
  const { hosted } = config;
  const setupTries = createBackoffLimiter({ clock, ...SETUP_TRIES_OVER_ALL });
  /**
   * At home only: set while no account exists; printed in the hub's terminal, never logged or
   * served. Online the code is NEXUS_SETUP_CODE, and nothing prints it.
   */
  let setupCode: string | undefined;

  /** Online, being on loopback means nothing: the proxy could be anyone. */
  const codeNeeded = (req: FastifyRequest) => !!hosted || !isLoopbackPeer(req);

  const requireSetupCode = (req: FastifyRequest, reply: FastifyReply, typed?: string) => {
    if (!codeNeeded(req)) return;
    if (!hosted) {
      if (setupCode && typed && sameCode(typed, setupCode)) return;
      log.info('first-run setup refused: wrong or missing setup code');
      throw new NexusError(
        'FORBIDDEN',
        'Setup code is missing or wrong (it is printed in the hub’s terminal)',
      );
    }
    if (!hosted.setupCode)
      throw new NexusError(
        'FORBIDDEN',
        'This hub cannot be set up yet: its owner must set NEXUS_SETUP_CODE and restart it',
      );
    const attempt = setupTries.attempt('all');
    if (attempt.retryAfterMs > 0) {
      const seconds = Math.ceil(attempt.retryAfterMs / 1000);
      reply.header('retry-after', seconds);
      throw new NexusError('RATE_LIMITED', `Too many requests; retry in ${seconds} s`);
    }
    if (typed && sameSetupCode(typed, hosted.setupCode)) return attempt.undo();
    log.info('first-run setup refused: wrong or missing setup code');
    throw new NexusError(
      'FORBIDDEN',
      'Setup code is missing or wrong (it is the NEXUS_SETUP_CODE set for this hub)',
    );
  };

  const activeSessionsOf = (userId: string) =>
    repos.sessions.listForUser(userId).filter((s) => isSessionActive(s, clock.now()));

  const requireAdmin = (req: FastifyRequest) => {
    const c = ctx.requireCtx(req);
    if (c.user.role !== 'admin') throw new NexusError('FORBIDDEN', 'Only an admin can do this');
    return c;
  };

  const checkPassword = (password: string, owner: PasswordOwner, field = 'password') => {
    const problem = passwordProblem(password, owner);
    if (problem) throw new NexusError('VALIDATION_FAILED', problem, { field });
  };

  const getUser = (id: string) => {
    const u = repos.users.get(id);
    if (!u) throw new NexusError('NOT_FOUND', `User ${id} not found`, { userId: id });
    return u;
  };

  const lastAdminGuard = (u: UserRecord, message: string) => {
    // Only admins who can sign in count.
    if (u.role === 'admin' && u.status === 'active' && repos.users.countAdmins() <= 1)
      throw new NexusError('CONFLICT', message, { userId: u.id });
  };

  const requireStatus = (u: UserRecord, status: UserRecord['status'], message: string) => {
    if (u.status !== status) throw new NexusError('CONFLICT', message, { userId: u.id });
  };

  const checkUsername = (username: string) => {
    if (usernameTaken(repos.users, username))
      throw new NexusError('CONFLICT', `Username "${username}" is taken`, {
        reason: 'username_taken',
      });
  };

  /**
   * The account may know the join codes of its networks, and could come back through one under
   * another name. Call it before the memberships go.
   */
  const revokeKnownCodes = (userId: string) => {
    for (const m of repos.networks.membershipsOf(userId))
      repos.accessCodes.revokeForNetwork(m.networkId, clock.nowIso());
  };

  /** Sessions, memberships, links and Google identity go; join codes they knew are replaced. */
  const removeAccount = (target: UserRecord, actorId?: string) => {
    ctx.revokeSessions(activeSessionsOf(target.id)); // close their sockets before the rows go
    repos.transaction(() => {
      revokeKnownCodes(target.id);
      repos.users.delete(target.id);
    });
    lifecycle.record('account.deleted', target, actorId);
  };

  /** Nobody may leave a hub or a network without someone to run it. */
  const mayLeave = (u: UserRecord) => {
    const refuse = (reason: string, message: string) => {
      throw new NexusError('CONFLICT', message, { reason });
    };
    if (u.role === 'admin' && repos.users.countAdmins() <= 1)
      refuse(
        'last_hub_owner',
        'You are the only owner of this hub. Make someone else an owner first',
      );
    for (const mine of repos.networks.membershipsOf(u.id)) {
      if (mine.status !== 'active') continue;
      const name = repos.networks.get(mine.networkId)!.name;
      const others = repos.networks
        .members(mine.networkId)
        .filter((m) => m.userId !== u.id && m.status === 'active');
      if (others.length === 0)
        refuse('only_member', `You are the only member of "${name}". Delete that network first`);
      const hasAdmin = others.some(
        (m) => m.role === 'admin' && repos.users.get(m.userId)?.status === 'active',
      );
      if (mine.role === 'admin' && !hasAdmin)
        refuse(
          'last_network_admin',
          `You are the only admin of "${name}". Make someone else an admin first`,
        );
    }
  };

  const full = () => repos.users.count() >= config.maxAccounts;
  /** Whether this hub takes sign-ups at all. */
  const requireSignupOpen = () => {
    if (repos.users.count() === 0)
      throw new NexusError('CONFLICT', 'This hub has no first account yet', {
        reason: 'setup_required',
      });
    if (!config.signup) throw new NexusError('FORBIDDEN', 'Sign-up is off on this hub');
    if (full())
      throw new NexusError('CONFLICT', 'This hub cannot take more accounts', {
        reason: 'account_limit',
      });
  };
  /** Everything that refuses a sign-up: asked before hashing, and again inside the transaction. */
  const requireSignup = (username: string) => {
    requireSignupOpen();
    checkUsername(username);
  };
  /** The account a sign-up makes. Call it in the transaction that asked requireSignup. */
  const createMember = (input: { username: string; passwordHash: string; email?: string }) => {
    const now = clock.now();
    return repos.users.create({
      id: ids.next('user'),
      ...input,
      at: now.toISOString(),
      role: 'member',
      // Only a sign-up with Google comes with a confirmed address.
      unusedExpiresAt: new Date(
        now.getTime() + (hosted && input.email === undefined ? LINK_TTL_MS : UNUSED_ACCOUNT_TTL_MS),
      ).toISOString(),
    });
  };

  /** Sign-up's rules and its limit, which sign-up with Google shares. */
  const signupRules = {
    requireOpen: requireSignupOpen,
    require: requireSignup,
    createMember,
    take: (req: FastifyRequest, reply: FastifyReply) => take(signups, req, reply),
  };

  return {
    signupRules,
    /** Called by the auth module's start(), after the env bootstrap. */
    start() {
      const empty = repos.users.count() === 0;
      setupCode = empty && !hosted ? generateOneTimeCode() : undefined;
      if (setupCode)
        log.info('no account yet: first-run setup is open (code printed on the console)');
      if (empty && hosted?.setupCode) log.info('no account yet: first-run setup is open');
      if (empty && hosted && !hosted.setupCode)
        log.warn('no account yet, and NEXUS_SETUP_CODE is not set: first-run setup is refused');
    },
    /** The current setup code, for the startup printout only. */
    setupCode: () => (repos.users.count() === 0 ? setupCode : undefined),

    publicRoutes(scope: FastifyInstance) {
      route(scope, 'getSetupStatus', async (req): Promise<SetupStatus> => {
        const needsSetup = repos.users.count() === 0;
        const google = ctx.googleConfig();
        return {
          needsSetup,
          codeRequired: needsSetup && codeNeeded(req),
          signupOpen: !needsSetup && config.signup && !full(),
          ...(lifecycle.canSend() ? { recovery: true } : {}),
          ...(config.emailRequired ? { emailRequired: true } : {}),
          ...(google ? { google } : {}),
          ...(hosted ? { hosted: true } : {}),
        };
      });

      route(scope, 'signup', async (req, reply) => {
        const body = req.body as SignupRequest;
        take(signups, req, reply);
        if (body.email) lifecycle.takeEmailAsk(clientIp(req), reply);
        requireSignup(body.username);
        const email = body.email?.toLowerCase();
        if (config.emailRequired && !email)
          throw new NexusError('VALIDATION_FAILED', 'Enter your email address', {
            field: 'email',
          });
        checkPassword(body.password, { username: body.username, email });
        const passwordHash = await hashPassword(body.password);
        const user = repos.transaction(() => {
          requireSignup(body.username);
          return createMember({ username: body.username, passwordHash });
        });
        lifecycle.record('account.created', user);
        if (email) lifecycle.startVerification(user, email);
        return ctx.issueSession(reply, repos.users.get(user.id)!, body.clientType);
      });

      route(
        scope,
        'completeSetup',
        async (req, reply) => {
          const body = req.body as SetupRequest;
          if (repos.users.count() > 0)
            throw new NexusError('CONFLICT', 'This hub already has an account; sign in instead');
          requireSetupCode(req, reply, body.setupCode);
          checkPassword(body.password, { username: body.username });
          const passwordHash = await hashPassword(body.password);
          const user = repos.transaction(() => {
            // re-checked inside the transaction: two concurrent setups can't both win
            if (repos.users.count() > 0)
              throw new NexusError('CONFLICT', 'This hub already has an account; sign in instead');
            const created = repos.users.create({
              id: ids.next('user'),
              username: body.username,
              passwordHash,
              at: clock.nowIso(),
              role: 'admin',
            });
            joinHome(ctx.deps, created.id);
            return created;
          });
          setupCode = undefined;
          lifecycle.record('account.created', user);
          return ctx.issueSession(reply, user, body.clientType);
        },
        { config: { rateLimit: ctx.rateLimit } },
      );
    },

    routes(scope: FastifyInstance) {
      // ---- own account ----
      route(scope, 'changePassword', async (req, reply) => {
        const { user, session } = ctx.requireCtx(req);
        const body = req.body as ChangePasswordRequest;
        take(passwordChanges, req, reply);
        const rec = getUser(user.id);
        // A Google-only account has no password yet; it gets one through a reset link.
        if (!(await verifyPassword(rec.passwordHash, body.currentPassword)))
          throw new NexusError('FORBIDDEN', 'Current password is wrong');
        checkPassword(
          body.newPassword,
          { username: rec.username, email: rec.email ?? rec.pendingEmail },
          'newPassword',
        );
        const passwordHash = await hashPassword(body.newPassword);
        repos.transaction(() => setPassword(repos, user.id, passwordHash));
        const others = activeSessionsOf(user.id).filter((s) => s.id !== session.id);
        const n = ctx.revokeSessions(others);
        log.info({ userId: user.id, signedOut: n }, 'sessions ended');
        ctx.forgetFailedSignIns(rec.username);
        lifecycle.record('password.changed', rec);
        lifecycle.passwordChanged(user.id);
        return reply.code(204).send();
      });

      route(scope, 'deleteAccount', async (req, reply) => {
        const { user } = ctx.requireCtx(req);
        const body = req.body as DeleteAccountRequest;
        take(passwordChanges, req, reply);
        const { passwordHash } = getUser(user.id);
        if (passwordHash) {
          if (body.currentPassword === undefined)
            throw new NexusError('VALIDATION_FAILED', 'Enter your current password', {
              field: 'currentPassword',
            });
          if (!(await verifyPassword(passwordHash, body.currentPassword)))
            throw new NexusError('FORBIDDEN', 'Current password is wrong');
        } else {
          if (body.idToken === undefined)
            throw new NexusError('VALIDATION_FAILED', 'Sign in with Google again to confirm', {
              field: 'idToken',
            });
          await ctx.proveGoogle(user.id, body.idToken);
        }
        // No await from here: what mayLeave saw is what gets deleted.
        const target = getUser(user.id);
        mayLeave(target);
        removeAccount(target);
        ctx.forgetFailedSignIns(target.username);
        reply.clearCookie(sessionCookieName(hosted), sessionCookieOptions(hosted));
        return reply.code(204).send();
      });

      route(scope, 'listSessions', async (req) => {
        const { user, session } = ctx.requireCtx(req);
        return {
          items: activeSessionsOf(user.id).map((s) => ({
            id: s.id,
            clientType: s.clientType,
            createdAt: s.createdAt,
            lastSeenAt: s.lastSeenAt,
            expiresAt: s.expiresAt,
            current: s.id === session.id,
          })),
        };
      });

      route(scope, 'revokeSession', async (req, reply) => {
        const { user } = ctx.requireCtx(req);
        const { id } = req.params as { id: string };
        const target = repos.sessions.get(id);
        // someone else's session looks exactly like an unknown one
        if (!target || target.userId !== user.id || !isSessionActive(target, clock.now()))
          throw new NexusError('NOT_FOUND', `Session ${id} not found`, { sessionId: id });
        ctx.revokeSessions([target]);
        return reply.code(204).send();
      });

      route(scope, 'revokeOtherSessions', async (req) => {
        const { user, session } = ctx.requireCtx(req);
        const revoked = ctx.revokeSessions(
          activeSessionsOf(user.id).filter((s) => s.id !== session.id),
        );
        return { revoked };
      });

      // ---- users (admin) ----
      route(scope, 'listUsers', async (req): Promise<UserList> => {
        requireAdmin(req);
        return {
          items: repos.users.list().map(lifecycle.adminView),
          mail: { transport: lifecycle.mailTransport },
        };
      });

      route(scope, 'createUser', async (req, reply): Promise<User> => {
        const me = requireAdmin(req);
        const body = req.body as CreateUserRequest;
        // The network the person joins: one the caller administers, or none if they have none.
        const networkId =
          body.networkId !== undefined || access.managedNetworkIds(me).size > 0
            ? access.targetNetwork(me, body.networkId)
            : undefined;
        const email = body.email?.toLowerCase();
        checkUsername(body.username);
        if (email && repos.users.findByEmail(email))
          throw new NexusError('CONFLICT', 'Another account uses this email');
        let passwordHash = '';
        if (body.password !== undefined) {
          checkPassword(body.password, { username: body.username, email });
          passwordHash = await hashPassword(body.password);
        }
        const invited = body.password === undefined;
        const user = repos.transaction(() => {
          const at = clock.nowIso();
          checkUsername(body.username); // again: hashing took a while
          const created = repos.users.create({
            id: ids.next('user'),
            username: body.username,
            passwordHash,
            at,
            role: body.role,
            status: invited ? 'invited' : 'active',
            ...(email !== undefined ? { email } : {}),
          });
          if (networkId !== undefined)
            repos.networks.putMember({
              networkId,
              userId: created.id,
              role: body.role,
              status: 'active',
              at,
            });
          return created;
        });
        reply.code(201);
        lifecycle.record('account.created', user, me.user.id);
        if (!invited) return lifecycle.adminView(user);
        const invitation = lifecycle.issueLink(user, 'invite', me.user.username);
        lifecycle.record('account.invited', user, me.user.id);
        return { ...publicUser(user), invitation };
      });

      route(scope, 'resendInvitation', async (req): Promise<User> => {
        const me = requireAdmin(req);
        const target = getUser((req.params as { id: string }).id);
        requireStatus(target, 'invited', 'This account has no open invitation');
        if (!target.email)
          throw new NexusError('CONFLICT', 'Add an email address first', { userId: target.id });
        const invitation = lifecycle.issueLink(target, 'invite', me.user.username);
        lifecycle.record('invitation.resent', target, me.user.id);
        return { ...publicUser(target), invitation };
      });

      route(scope, 'revokeInvitation', async (req, reply) => {
        const me = requireAdmin(req);
        const target = getUser((req.params as { id: string }).id);
        requireStatus(target, 'invited', 'This account has no open invitation');
        repos.users.delete(target.id);
        lifecycle.record('invitation.revoked', target, me.user.id);
        return reply.code(204).send();
      });

      route(scope, 'disableUser', async (req): Promise<User> => {
        const me = requireAdmin(req);
        const target = getUser((req.params as { id: string }).id);
        if (target.id === me.user.id)
          throw new NexusError('CONFLICT', 'You cannot disable your own account');
        if (target.status === 'invited')
          throw new NexusError('CONFLICT', 'Revoke the invitation instead');
        if (target.status === 'disabled') return lifecycle.adminView(target);
        lastAdminGuard(target, 'The last admin cannot be disabled');
        const updated = repos.transaction(() => {
          revokeKnownCodes(target.id);
          return repos.users.setStatus(target.id, 'disabled')!;
        });
        repos.accountTokens.deleteForUser(target.id);
        ctx.revokeSessions(activeSessionsOf(target.id));
        lifecycle.record('account.disabled', updated, me.user.id);
        return lifecycle.adminView(updated);
      });

      route(scope, 'enableUser', async (req): Promise<User> => {
        const me = requireAdmin(req);
        const target = getUser((req.params as { id: string }).id);
        if (target.status === 'invited')
          throw new NexusError('CONFLICT', 'This account has not joined yet');
        if (target.status === 'active') return lifecycle.adminView(target);
        const updated = repos.users.setStatus(target.id, 'active')!;
        lifecycle.record('account.enabled', updated, me.user.id);
        return lifecycle.adminView(updated);
      });

      route(scope, 'sendPasswordReset', async (req): Promise<AccountLink> => {
        const me = requireAdmin(req);
        const target = getUser((req.params as { id: string }).id);
        requireStatus(target, 'active', 'Only an active account can reset its password');
        if (!target.email)
          throw new NexusError('CONFLICT', 'Add an email address first', { userId: target.id });
        const link = lifecycle.issueLink(target, 'reset', me.user.username);
        lifecycle.record('password.reset_requested', target, me.user.id);
        return link;
      });

      route(scope, 'updateUser', async (req) => {
        const me = requireAdmin(req);
        const { id } = req.params as { id: string };
        const body = req.body as UpdateUserRequest;
        const email = body.email?.toLowerCase();
        const target = getUser(id);
        if (body.role && body.role !== 'admin')
          lastAdminGuard(target, 'The last admin cannot be demoted');
        const newEmail = email !== undefined && email !== target.email;
        let unlinkedGoogle = false;
        const updated = repos.transaction(() => {
          if (newEmail) {
            repos.users.setEmail(id, email);
            repos.users.setPendingEmail(id, undefined);
            repos.accountTokens.deleteForUser(id); // links sent to the old address stop working
            // R-2: the Google account of the old address must not keep signing in.
            unlinkedGoogle = !!repos.googleIdentities.findByUser(id);
            if (unlinkedGoogle) repos.googleIdentities.unlink(id);
            if (hosted && target.email === undefined)
              repos.users.extendUnused(
                id,
                new Date(clock.now().getTime() + UNUSED_ACCOUNT_TTL_MS).toISOString(),
              );
          }
          if (body.role) repos.users.setRole(id, body.role);
          return getUser(id);
        });
        if (newEmail) lifecycle.record('account.email_changed', updated, me.user.id);
        // Invited accounts are left out: there the old address was never theirs to lose.
        if (newEmail && target.email && target.status !== 'invited')
          lifecycle.emailReplaced(updated, target.email);
        if (unlinkedGoogle) lifecycle.record('google.unlinked', updated, me.user.id);
        if (body.role && body.role !== target.role) {
          lifecycle.record('account.role_changed', updated, me.user.id);
          ctx.deps.bus.publish({ type: 'access.updated', userIds: [id], at: clock.nowIso() });
        }
        return lifecycle.adminView(updated);
      });

      route(scope, 'deleteUser', async (req, reply) => {
        const me = requireAdmin(req);
        const { id } = req.params as { id: string };
        const target = getUser(id);
        if (target.id === me.user.id)
          throw new NexusError('CONFLICT', 'You cannot delete your own account', { userId: id });
        lastAdminGuard(target, 'The last admin cannot be deleted');
        removeAccount(target, me.user.id);
        return reply.code(204).send();
      });

      route(scope, 'resetUserPassword', async (req, reply) => {
        const me = requireAdmin(req);
        const { id } = req.params as { id: string };
        const { newPassword } = req.body as { newPassword: string };
        const target = getUser(id);
        if (target.status === 'invited')
          throw new NexusError(
            'CONFLICT',
            'This account has not joined yet; resend the invitation',
          );
        checkPassword(
          newPassword,
          { username: target.username, email: target.email ?? target.pendingEmail },
          'newPassword',
        );
        const passwordHash = await hashPassword(newPassword);
        repos.transaction(() => setPassword(repos, id, passwordHash));
        const n = ctx.revokeSessions(activeSessionsOf(id));
        log.info({ userId: id, signedOut: n }, 'sessions ended');
        ctx.forgetFailedSignIns(target.username);
        lifecycle.record('password.reset', target, me.user.id);
        lifecycle.passwordChanged(id);
        return reply.code(204).send();
      });

      route(scope, 'listAccountEvents', async (req) => {
        requireAdmin(req);
        const q = req.query as { limit: number; before?: string };
        return repos.accountEvents.list({
          limit: q.limit,
          ...(q.before !== undefined ? { before: q.before } : {}),
        });
      });
    },
  };
}
