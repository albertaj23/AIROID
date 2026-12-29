/** ADR-0014: ID-token verification, key caching, test-issuer gating, PKCE and the state cookie. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { silentLogger } from '../../../src/core/logger.js';
import { createAuthModule } from '../../../src/modules/auth/index.js';
import {
  InvalidIdToken,
  STATE_TTL_MS,
  cacheTtlMs,
  createGoogleClient,
  createStateSigner,
  googleSettings,
  pkceChallenge,
} from '../../../src/modules/auth/oidc.js';
import { CLIENT_ID, startIssuer, type Issuer } from '../../helpers/oidc-issuer.js';
import { buildTestApp } from '../../helpers/test-app.js';

let issuer: Issuer;
beforeAll(async () => {
  issuer = await startIssuer();
});
afterAll(() => issuer.close());

const testEnv = () => ({
  NEXUS_GOOGLE_CLIENT_ID: CLIENT_ID,
  NEXUS_ENV: 'test',
  NEXUS_OIDC_TEST_ISSUER: `${issuer.url}/`,
});

describe('[NFR-SEC-01] the test issuer is honoured only when NEXUS_ENV=test', () => {
  it('settings point at Google in every other environment', () => {
    expect(googleSettings(testEnv(), silentLogger)?.jwksUrl).toBe(`${issuer.url}/jwks`);
    for (const NEXUS_ENV of [undefined, '', 'production', 'Test', 'development']) {
      const s = googleSettings({ ...testEnv(), NEXUS_ENV }, silentLogger)!;
      expect(s.jwksUrl).toBe('https://www.googleapis.com/oauth2/v3/certs');
      expect(s.tokenUrl).toBe('https://oauth2.googleapis.com/token');
      expect(s.issuers).toEqual(['https://accounts.google.com', 'accounts.google.com']);
    }
    expect(googleSettings({}, silentLogger)).toBeUndefined();
  });

  it('a token from it is refused by a hub outside test mode, which never contacts it', async () => {
    const asked: string[] = [];
    const t = await buildTestApp((deps) =>
      createAuthModule(deps, {
        env: { ...testEnv(), NEXUS_ENV: 'production' },
        // stands in for Google: no keys, and nothing leaves the machine
        fetch: async (input) => {
          asked.push(String(input));
          return Response.json({ keys: [] });
        },
      }),
    );
    const res = await t.inject({
      method: 'POST',
      url: `${API_PREFIX}/auth/google/token`,
      payload: {
        idToken: await issuer.sign({ email: 'a@example.com' }, t.deps.clock.now().getTime()),
        clientType: 'web',
      },
    });
    expect(res.statusCode).toBe(401);
    expect(asked).toEqual(['https://www.googleapis.com/oauth2/v3/certs']);
    await t.close();
  });
});

describe('ID tokens and signing keys', () => {
  const client = (clock: FakeClock, fetcher?: typeof fetch) =>
    createGoogleClient(googleSettings(testEnv(), silentLogger)!, clock, fetcher);
  const jwksHits = () => issuer.hits.filter((h) => h === 'GET /jwks').length;

  it('[ADR-0014] keys are cached as the headers allow and refetched after a rotation', async () => {
    const clock = new FakeClock(new Date().toISOString());
    const c = client(clock);
    const sign = () => issuer.sign({ email: 'A@Example.com' }, clock.now().getTime());
    const before = jwksHits();
    expect(await c.verify(await sign())).toMatchObject({ email: 'a@example.com' });
    await c.verify(await sign());
    expect(jwksHits() - before).toBe(1);
    clock.set(new Date(clock.now().getTime() + 301_000)); // past max-age=300
    await c.verify(await sign());
    expect(jwksHits() - before).toBe(2);

    await issuer.rotate();
    // within the cooldown an unknown key is refused without another fetch
    await expect(c.verify(await sign())).rejects.toBeInstanceOf(InvalidIdToken);
    expect(jwksHits() - before).toBe(2);
    clock.set(new Date(clock.now().getTime() + 61_000));
    await c.verify(await sign());
    expect(jwksHits() - before).toBe(3);
  });

  it('[ADR-0014] unreachable keys are not a wrong token', async () => {
    const clock = new FakeClock(new Date().toISOString());
    for (const fetcher of [
      async () => Promise.reject(new Error('offline')),
      async () => new Response('no', { status: 500 }),
    ]) {
      await expect(client(clock, fetcher).verify('a.b.c')).rejects.toMatchObject({
        code: 'ADAPTER_ERROR',
      });
    }
  });

  it('reads max-age, age and no-store', () => {
    const ttl = (h: Record<string, string>) => cacheTtlMs(new Headers(h));
    expect(ttl({ 'cache-control': 'public, max-age=100', age: '40' })).toBe(60_000);
    expect(ttl({ 'cache-control': 'no-store' })).toBe(0);
    expect(ttl({})).toBe(300_000);
  });
});

describe('PKCE and the state cookie', () => {
  it('[NFR-SEC-01] S256 matches RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('[NFR-SEC-01] sealed state: tamper-proof, expiring, key-bound', () => {
    const signer = createStateSigner();
    const state = { state: 's', nonce: 'n', verifier: 'v', expiresAt: STATE_TTL_MS };
    const sealed = signer.seal(state);
    expect(signer.open(sealed, 0)).toEqual(state);
    expect(signer.open(sealed, STATE_TTL_MS)).toBeUndefined();
    expect(createStateSigner().open(sealed, 0)).toBeUndefined();
    const [data, mac] = sealed.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...state, state: 'x' })).toString('base64url');
    for (const bad of [`${forged}.${mac}`, data, `${data}.`, `${sealed}.x`, '', undefined])
      expect(signer.open(bad, 0)).toBeUndefined();
  });
});
