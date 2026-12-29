/** Session lifetime rules (ADR-0003): 30-day sliding expiry, refreshed at most once a minute. */
import { SESSION_COOKIE } from '@nexus/contracts';
import type { SessionRecord } from '../../core/repositories.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TOUCH_INTERVAL_MS = 60 * 1000;
export const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export const expiresAtFrom = (now: Date): string =>
  new Date(now.getTime() + SESSION_TTL_MS).toISOString();

/** Usable: not revoked and not yet expired. A session expiring exactly now is expired. */
export const isSessionActive = (s: SessionRecord, now: Date): boolean =>
  !s.revokedAt && Date.parse(s.expiresAt) > now.getTime();

/** True when the last refresh is at least TOUCH_INTERVAL_MS old. */
export const needsTouch = (s: SessionRecord, now: Date): boolean =>
  now.getTime() - Date.parse(s.lastSeenAt) >= TOUCH_INTERVAL_MS;

/** Online, the `__Host-` prefix: the browser takes it only over HTTPS, for this host alone. */
export const sessionCookieName = (hosted: object | undefined): string =>
  hosted ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;

/** The same attributes to set and to clear it. */
export const sessionCookieOptions = (hosted: object | undefined) => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/',
  ...(hosted ? { secure: true } : {}),
});
