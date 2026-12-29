import type { Access, SetupStatus, User } from '@nexus/contracts';
import type { ApiClient } from '../api/client';
import { ApiError, isApiError } from '../api/errors';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated' | 'unreachable';

export interface AuthState {
  status: AuthStatus;
  user?: User;
  /**
   * What the account may use (ADR-0015), from GET /auth/me and `access.changed`. Unknown until
   * the first of those arrives; the UI then goes by the role.
   */
  access?: Access;
  /** Short notice shown on the login page (e.g. "session expired"). */
  notice?: string;
  /**
   * GET /auth/setup while signed out (ADR-0008). `needsSetup` replaces sign-in with
   * "Create your admin account". Absent until known, or when the hub did not answer.
   */
  setup?: SetupStatus;
}

export const SESSION_EXPIRED_NOTICE = 'Your session has expired. Please sign in again.';
export const SIGNED_OUT_NOTICE = 'You have been signed out.';
/** Close 4001 (ADR-0008): a password change or reset, a revoked session, a deleted account. */
export const SIGNED_OUT_REMOTE_NOTICE = 'You were signed out (password changed or session ended).';

export const ACCOUNT_DELETED_NOTICE = 'Your account was deleted.';

const withAccess = (access: Access | undefined) => (access ? { access } : {});

/**
 * Owns the web session (ADR-0003: HttpOnly cookie, never visible to scripts).
 * The cookie itself is the session; this only tracks what the UI should show.
 */
export class AuthController {
  private state: AuthState = { status: 'checking' };
  private listeners = new Set<() => void>();
  private api: ApiClient | null = null;
  private onSignedOut: () => void = () => {};

  /** Wired after construction because the API client reports 401s back here. */
  attach(api: ApiClient, onSignedOut: () => void): void {
    this.api = api;
    this.onSignedOut = onSignedOut;
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): AuthState => this.state;

  /** Startup: GET /auth/me decides between the app and the login (or first-run setup) page. */
  async check(): Promise<void> {
    this.set({ status: 'checking' });
    try {
      const me = await this.requireApi().getMe();
      this.set({ status: 'authenticated', user: me.user, ...withAccess(me.access) });
    } catch (e) {
      if (isApiError(e) && e.status === 401) {
        this.set({ status: 'unauthenticated', ...(await this.setupStatus()) });
      } else this.set({ status: 'unreachable', notice: isApiError(e) ? e.message : undefined });
    }
  }

  /** Re-reads GET /auth/setup while signed out (e.g. after a 409 "already has an account"). */
  async refreshSetup(notice?: string): Promise<void> {
    if (this.state.status === 'authenticated') return;
    const setup = await this.setupStatus();
    this.set({ status: 'unauthenticated', ...(notice ? { notice } : {}), ...setup });
  }

  /**
   * Re-reads GET /auth/me without leaving the app (e.g. after an admin changed their own role).
   * A 401 is handled by the API client (sessionExpired).
   */
  async refreshUser(): Promise<void> {
    if (this.state.status !== 'authenticated') return;
    try {
      const me = await this.requireApi().getMe();
      if (this.state.status !== 'authenticated') return;
      const next: AuthState = {
        status: 'authenticated',
        user: me.user,
        ...withAccess(me.access),
      };
      // Every resync asks again: keep the same object when nothing changed.
      if (JSON.stringify(next) !== JSON.stringify(this.state)) this.set(next);
    } catch {
      // Keep what we have; the next call shows any real problem.
    }
  }

  /** `access.changed`: applies at once, before the resnapshot lands. */
  setAccess(access: Access): void {
    if (this.state.status === 'authenticated') this.set({ ...this.state, access });
  }

  /** Throws ApiError (e.g. 401 bad credentials, 429 rate limited) for the form to show. */
  async login(username: string, password: string): Promise<void> {
    const res = await this.requireApi().login({ username, password, clientType: 'web' });
    await this.signedIn(res.user);
  }

  /** Open sign-up (POST /auth/signup): a new account in no network. Throws ApiError. */
  async signup(username: string, password: string, email?: string): Promise<void> {
    const res = await this.requireApi().signup({
      username,
      password,
      clientType: 'web',
      ...(email ? { email } : {}),
    });
    await this.signedIn(res.user);
  }

  /** Finishes a Google sign-up; the ticket is in an httpOnly cookie (ADR-0019). Throws ApiError. */
  async googleSignup(username: string, password?: string): Promise<void> {
    const res = await this.requireApi().completeGoogleSignup({
      username,
      clientType: 'web',
      ...(password ? { password } : {}),
    });
    await this.signedIn(res.user);
  }

  /** DELETE /auth/me succeeded: the session went with the account. */
  accountDeleted(): void {
    this.signOut(ACCOUNT_DELETED_NOTICE);
  }

  /** First-run setup (POST /auth/setup): creates the first admin and signs in. Throws ApiError. */
  async completeSetup(username: string, password: string, setupCode?: string): Promise<void> {
    const res = await this.requireApi().completeSetup({
      username,
      password,
      clientType: 'web',
      ...(setupCode ? { setupCode } : {}),
    });
    await this.signedIn(res.user);
  }

  /** Accepts an emailed invitation with a new password (ADR-0014); signs in. Throws ApiError. */
  async join(token: string, password: string): Promise<void> {
    const res = await this.requireApi().completeJoin({ token, password, clientType: 'web' });
    await this.signedIn(res.user);
  }

  async logout(): Promise<void> {
    try {
      await this.requireApi().logout();
    } catch {
      // The session is gone either way; a failed request must not keep the user signed in.
    }
    this.signOut(SIGNED_OUT_NOTICE);
  }

  /** Any authenticated call answered 401. */
  sessionExpired(): void {
    if (this.state.status !== 'authenticated') return;
    this.signOut(SESSION_EXPIRED_NOTICE);
  }

  /** The WebSocket closed with 4001: the session was ended on the hub. */
  signedOutRemotely(): void {
    if (this.state.status !== 'authenticated') return;
    this.signOut(SIGNED_OUT_REMOTE_NOTICE);
  }

  /**
   * Memberships decide where a new session lands, so they are asked for before the app shows.
   * A failed answer only leaves them unknown; the realtime sync asks again.
   */
  private async signedIn(user: User): Promise<void> {
    let access: Access | undefined;
    try {
      const me = await this.requireApi().getMe();
      if (me.user.id === user.id) access = me.access;
    } catch {
      // Signed in all the same.
    }
    this.set({ status: 'authenticated', user, ...withAccess(access) });
  }

  private async setupStatus(): Promise<{ setup?: SetupStatus }> {
    try {
      return { setup: await this.requireApi().getSetupStatus() };
    } catch {
      return {}; // an older hub or a hiccup: plain sign-in still works
    }
  }

  private signOut(notice: string): void {
    this.set({ status: 'unauthenticated', notice });
    this.onSignedOut();
  }

  private requireApi(): ApiClient {
    if (!this.api) throw new ApiError(0, 'NETWORK_ERROR', 'API client not attached');
    return this.api;
  }

  private set(s: AuthState): void {
    this.state = s;
    for (const l of this.listeners) l();
  }
}
