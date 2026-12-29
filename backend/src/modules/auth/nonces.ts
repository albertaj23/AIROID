/**
 * Nonces for the ID tokens that clients post (ADR-0019): issued by the hub, single use, kept in
 * memory. The web redirect flow has its own nonce in the state cookie and does not use these.
 */
import type { GoogleNonce } from '@nexus/contracts';
import type { Clock } from '../../core/clock.js';
import { randomValue, type GoogleProfile } from './oidc.js';

export const NONCE_TTL_MS = 10 * 60_000;
/** Anyone may ask for one, so the oldest is dropped beyond this many. */
export const MAX_NONCES = 10_000;

export function createNonceStore(clock: Clock, required: boolean, max = MAX_NONCES) {
  /** Nonce to expiry (epoch ms), in the order issued. */
  const issued = new Map<string, number>();
  return {
    issue(): GoogleNonce {
      const nonce = randomValue();
      const expiresAt = clock.now().getTime() + NONCE_TTL_MS;
      issued.set(nonce, expiresAt);
      if (issued.size > max) issued.delete(issued.keys().next().value!);
      return { nonce, expiresAt: new Date(expiresAt).toISOString() };
    },

    /**
     * Whether a verified ID token may be used, and uses up its nonce. A nonce in the body or in
     * the token must be one issued here; older apps send none, which `required` ends. Call only
     * after the signature verified.
     */
    accept(profile: GoogleProfile, sent?: string): boolean {
      const claim = profile.nonce;
      if (claim === undefined) return sent === undefined && !required;
      if (sent !== undefined && sent !== claim) return false;
      const expiresAt = issued.get(claim);
      issued.delete(claim);
      return expiresAt !== undefined && expiresAt > clock.now().getTime();
    },
  };
}
export type NonceStore = ReturnType<typeof createNonceStore>;
