/**
 * A local OpenID issuer for tests (ADR-0014): its own RS256 key, /jwks and /token on loopback.
 * No Google involved. `authorize` stands in for the consent screen.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export const CLIENT_ID = 'test-client.apps.example';
export const CLIENT_SECRET = 'test-client-secret-not-a-real-one';

export interface Claims {
  sub?: string;
  email?: string;
  email_verified?: unknown;
  nonce?: string;
  aud?: string;
  iss?: string;
  /** Seconds since the epoch. */
  iat?: number;
  exp?: number;
}

export async function startIssuer() {
  let kid = 'k1';
  let pair = await generateKeyPair('RS256');
  const codes = new Map<string, { challenge: string; idToken: string; redirectUri: string }>();
  const hits: string[] = [];
  let url = '';

  const sign = async (claims: Claims = {}, at = Date.now()) => {
    const now = Math.floor(at / 1000);
    const { aud, iss, iat, exp, sub, ...rest } = claims;
    return new SignJWT({ email_verified: true, ...rest })
      .setProtectedHeader({ alg: 'RS256', kid })
      .setSubject(sub ?? 'google-sub-1')
      .setIssuer(iss ?? url)
      .setAudience(aud ?? CLIENT_ID)
      .setIssuedAt(iat ?? now)
      .setExpirationTime(exp ?? now + 3600)
      .sign(pair.privateKey);
  };

  const server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      void (async () => {
        const json = (status: number, value: unknown, headers: Record<string, string> = {}) => {
          res.writeHead(status, { 'content-type': 'application/json', ...headers });
          res.end(JSON.stringify(value));
        };
        if (req.url === '/jwks') {
          const jwk = { ...(await exportJWK(pair.publicKey)), kid, alg: 'RS256', use: 'sig' };
          return json(200, { keys: [jwk] }, { 'cache-control': 'public, max-age=300' });
        }
        if (req.url === '/token' && req.method === 'POST') {
          const form = new URLSearchParams(body);
          const entry = codes.get(form.get('code') ?? '');
          const challenge = createHash('sha256')
            .update(form.get('code_verifier') ?? '')
            .digest('base64url');
          if (
            !entry ||
            challenge !== entry.challenge ||
            form.get('client_secret') !== CLIENT_SECRET ||
            form.get('redirect_uri') !== entry.redirectUri
          )
            return json(400, { error: 'invalid_grant' });
          codes.delete(form.get('code')!);
          return json(200, { id_token: entry.idToken });
        }
        return json(404, {});
      })();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  return {
    url,
    hits,
    sign,
    /** Consents at an authorization URL the hub built; returns what Google would send back. */
    async authorize(authorizationUrl: string, claims: Claims = {}) {
      const q = new URL(authorizationUrl).searchParams;
      const code = `code-${codes.size}-${Math.random().toString(36).slice(2)}`;
      codes.set(code, {
        challenge: q.get('code_challenge')!,
        redirectUri: q.get('redirect_uri')!,
        idToken: await sign({ nonce: q.get('nonce')!, ...claims }),
      });
      return { code, state: q.get('state')! };
    },
    async rotate() {
      kid = `${kid}-next`;
      pair = await generateKeyPair('RS256');
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
export type Issuer = Awaited<ReturnType<typeof startIssuer>>;
