import { isApiError } from '../api/errors';

/** The parts of Web Crypto used here (injectable for tests). */
export interface CryptoLike {
  randomUUID?: () => string;
  getRandomValues(array: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>;
}

/** Same rule as the contract's IdempotencyKey: 8-64 chars of A-Z a-z 0-9 _ - (CCR-REV-001). */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * A fresh key for one user action: `web-` + a random UUID (36 chars of hex and "-").
 * `crypto.randomUUID` exists only in secure contexts, and the dashboard is usually served over
 * plain http on a LAN address, so fall back to 16 random bytes from getRandomValues (available
 * everywhere) encoded as base64url.
 */
export function newIdempotencyKey(c: CryptoLike = globalThis.crypto): string {
  if (typeof c.randomUUID === 'function') return `web-${c.randomUUID()}`;
  return `web-${base64url(c.getRandomValues(new Uint8Array(16)))}`;
}

/**
 * Failures after which the SAME attempt may be retried with the SAME key: the request may or may
 * not have reached the hub (network error, our timeout, or a gateway hiccup). The hub
 * deduplicates by key, so a retry never executes the command twice. Anything the hub answered
 * with a decision (4xx, including 409 CONFLICT) is final.
 */
export function isRetryableCommandError(e: unknown): boolean {
  if (!isApiError(e)) return false;
  return e.code === 'NETWORK_ERROR' || e.code === 'TIMEOUT' || e.status === 502 || e.status === 503;
}
