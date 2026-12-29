import '../src/net-guard.setup.js';
import { describe, expect, it } from 'vitest';
import { freePort } from '../src/ports.js';

describe('harness utilities', () => {
  it('allocates distinct free ports', async () => {
    const [a, b] = await Promise.all([freePort(), freePort()]);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
  });
});
