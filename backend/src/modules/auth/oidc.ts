/**
 * Google sign-in (ADR-0014): settings, ID-token verification with `jose`, the code exchange and the
 * signed cookie that carries PKCE state through the redirect. The only outbound calls are to
 * Google (signing keys and token endpoint).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet } from 'jose';
import { API_PREFIX } from '@nexus/contracts';
import type { Clock } from '../../core/clock.js';
import { NexusError } from '../../core/errors.js';
import type { Logger } from '../../core/logger.js';

export interface GoogleSettings {
  clientId: string;
  /** Only the web redirect flow needs it. */
  clientSecret?: string;
  issuers: string[];
  authorizationUrl: string;
  tokenUrl: string;
  jwksUrl: string;
}

const GOOGLE = {
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
  authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
};

/** Undefined when no client id is configured. The test issuer counts only when NEXUS_ENV=test. */
export function googleSettings(env: NodeJS.ProcessEnv, log: Logger): GoogleSettings | undefined {
  const clientId = env.NEXUS_GOOGLE_CLIENT_ID?.trim();
  if (!clientId) return undefined;
  const clientSecret = env.NEXUS_GOOGLE_CLIENT_SECRET?.trim();
  let issuer = env.NEXUS_OIDC_TEST_ISSUER?.trim().replace(/\/+$/, '');
  if (issuer && env.NEXUS_ENV !== 'test') {
    log.warn('NEXUS_OIDC_TEST_ISSUER ignored: it is only honoured when NEXUS_ENV=test');
    issuer = undefined;
  }
  return {
    clientId,
    ...(clientSecret ? { clientSecret } : {}),
    ...(issuer
      ? {
          issuers: [issuer],
          authorizationUrl: `${issuer}/authorize`,
          tokenUrl: `${issuer}/token`,
          jwksUrl: `${issuer}/jwks`,
        }
      : GOOGLE),
  };
}

export interface GoogleProfile {
  sub: string;
  /** Lower-cased, and verified by Google. */
  email: string;
  nonce?: string;
}

/** The ID token did not verify. The route picks the status (401 or 403). */
export class InvalidIdToken extends Error {}

const unreachable = () =>
  new NexusError('ADAPTER_ERROR', 'Google could not be reached to check the sign-in');

const CLOCK_SKEW_S = 60;
const DEFAULT_JWKS_TTL_MS = 5 * 60_000;
/** An unknown key id refetches the keys at most this often. */
const REFETCH_COOLDOWN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

/** How long the response headers allow the keys to be kept. */
export function cacheTtlMs(headers: Headers): number {
  const control = headers.get('cache-control') ?? '';
  if (/\b(no-store|no-cache)\b/i.test(control)) return 0;
  const maxAge = /\bmax-age=(\d+)/i.exec(control);
  if (!maxAge) return DEFAULT_JWKS_TTL_MS;
  return Math.max(0, Number(maxAge[1]) - Number(headers.get('age') ?? 0)) * 1000;
}

export function createGoogleClient(
  settings: GoogleSettings,
  clock: Clock,
  doFetch: typeof fetch = (input, init) => fetch(input, init),
) {
  let cache:
    | { keys: ReturnType<typeof createLocalJWKSet>; fetchedAt: number; expiresAt: number }
    | undefined;
  let loading: Promise<NonNullable<typeof cache>> | undefined;

  const load = () =>
    (loading ??= (async () => {
      try {
        const res = await doFetch(settings.jwksUrl, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) throw unreachable();
        const keys = createLocalJWKSet((await res.json()) as JSONWebKeySet);
        const now = clock.now().getTime();
        return (cache = { keys, fetchedAt: now, expiresAt: now + cacheTtlMs(res.headers) });
      } catch {
        throw unreachable();
      } finally {
        loading = undefined;
      }
    })());

  const check = async (idToken: string, keys: ReturnType<typeof createLocalJWKSet>) => {
    const now = clock.now();
    const { payload } = await jwtVerify(idToken, keys, {
      issuer: settings.issuers,
      audience: settings.clientId,
      algorithms: ['RS256'],
      clockTolerance: CLOCK_SKEW_S,
      currentDate: now,
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    if (payload.iat! > now.getTime() / 1000 + CLOCK_SKEW_S) throw new InvalidIdToken('iat');
    return payload;
  };

  return {
    async verify(idToken: string): Promise<GoogleProfile> {
      const current = cache && cache.expiresAt > clock.now().getTime() ? cache : await load();
      try {
        let payload;
        try {
          payload = await check(idToken, current.keys);
        } catch (err) {
          const stale = clock.now().getTime() - current.fetchedAt >= REFETCH_COOLDOWN_MS;
          if (!(err instanceof errors.JWKSNoMatchingKey) || !stale) throw err;
          payload = await check(idToken, (await load()).keys); // Google rotated its keys
        }
        const { sub, email, email_verified: verified, nonce } = payload;
        if (!sub || typeof email !== 'string' || verified !== true)
          throw new InvalidIdToken('email not verified');
        return {
          sub,
          email: email.toLowerCase(),
          ...(typeof nonce === 'string' ? { nonce } : {}),
        };
      } catch (err) {
        if (err instanceof NexusError || err instanceof InvalidIdToken) throw err;
        throw new InvalidIdToken('verification failed');
      }
    },

    authorizationUrl(p: { redirectUri: string; state: string; nonce: string; verifier: string }) {
      const url = new URL(settings.authorizationUrl);
      url.search = new URLSearchParams({
        client_id: settings.clientId,
        redirect_uri: p.redirectUri,
        response_type: 'code',
        scope: 'openid email',
        state: p.state,
        nonce: p.nonce,
        code_challenge: pkceChallenge(p.verifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString();
      return url.toString();
    },

    /** Trades the authorization code for the ID token. */
    async exchangeCode(code: string, verifier: string, redirectUri: string): Promise<string> {
      let res: Response;
      try {
        res = await doFetch(settings.tokenUrl, {
          method: 'POST',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            client_id: settings.clientId,
            client_secret: settings.clientSecret ?? '',
            redirect_uri: redirectUri,
            code_verifier: verifier,
          }).toString(),
        });
      } catch {
        throw unreachable();
      }
      const body = (await res.json().catch(() => ({}))) as { id_token?: unknown };
      if (!res.ok || typeof body.id_token !== 'string') throw new InvalidIdToken('code refused');
      return body.id_token;
    },
  };
}
export type GoogleClient = ReturnType<typeof createGoogleClient>;

// ---------------------------------------------------------------- PKCE and the state cookie

/** 32 random bytes, base64url: state, nonce and PKCE verifier. */
export const randomValue = () => randomBytes(32).toString('base64url');

/** PKCE S256 (RFC 7636). */
export const pkceChallenge = (verifier: string) =>
  createHash('sha256').update(verifier, 'ascii').digest('base64url');

/** Both cookies of the Google flows are scoped to these routes. */
export const GOOGLE_COOKIE_PATH = `${API_PREFIX}/auth/google`;
export const STATE_COOKIE = 'nexus_oauth';
/** The web's sign-up ticket (ADR-0019). */
export const SIGNUP_COOKIE = 'nexus_signup';
export const STATE_TTL_MS = 10 * 60_000;

export interface OAuthState {
  state: string;
  nonce: string;
  verifier: string;
  /** Epoch ms. */
  expiresAt: number;
  /** Set when the flow finishes an invitation. */
  joinToken?: string;
  /** Set when a signed-in user links their account. */
  link?: { userId: string; sessionId: string };
}

/**
 * HMAC-signed, expiring value. The key is random for each signer, so what one seals another
 * refuses, and lives only in this process: a restart voids open flows.
 */
export function createSigner<T extends { expiresAt: number }>(key: Buffer = randomBytes(32)) {
  const mac = (data: string) => createHmac('sha256', key).update(data).digest();
  /** The value if the signature is right, expired or not. */
  const read = (sealed: string | undefined): T | undefined => {
    const [data, signature, extra] = (sealed ?? '').split('.');
    if (!data || !signature || extra !== undefined) return undefined;
    const got = Buffer.from(signature, 'base64url');
    const want = mac(data);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as T;
  };
  return {
    seal(value: T): string {
      const data = Buffer.from(JSON.stringify(value)).toString('base64url');
      return `${data}.${mac(data).toString('base64url')}`;
    },
    read,
    open(sealed: string | undefined, now: number): T | undefined {
      const value = read(sealed);
      return value && value.expiresAt > now ? value : undefined;
    },
  };
}
export const createStateSigner = (key?: Buffer) => createSigner<OAuthState>(key);
