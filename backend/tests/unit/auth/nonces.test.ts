/** ADR-0019: the nonce store is bounded, since anyone may ask for one. */
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../src/core/clock.js';
import { createNonceStore } from '../../../src/modules/auth/nonces.js';

const profile = (nonce: string) => ({ sub: 's', email: 'a@example.com', nonce });

describe('[NFR-SEC-01] nonce store', () => {
  it('drops the oldest beyond its cap', () => {
    const store = createNonceStore(new FakeClock('2026-12-29T00:00:00.000Z'), false, 2);
    const [a, b, c] = [store.issue(), store.issue(), store.issue()];
    expect(store.accept(profile(a.nonce))).toBe(false);
    expect(store.accept(profile(b.nonce))).toBe(true);
    expect(store.accept(profile(c.nonce))).toBe(true);
  });
});
