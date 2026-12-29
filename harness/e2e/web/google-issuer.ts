/** A stand-in for Google in the browser specs (ADR-0014). No request leaves the machine. */
import http from 'node:http';
import { startIssuer, type Issuer } from '../../../backend/tests/helpers/oidc-issuer.js';

/**
 * The hub redirects the browser to `<issuer>/authorize`, which the backend's issuer does not
 * serve: this front adds that page (instant consent as `who`) and passes /jwks and /token through.
 */
export async function startGoogle() {
  const issuer: Issuer = await startIssuer();
  const who = { sub: 'google-sub-kim', email: 'kim@example.com' };
  let url = '';
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      void (async () => {
        const at = new URL(req.url!, url);
        if (at.pathname === '/authorize') {
          const { code, state } = await issuer.authorize(at.href, { ...who, iss: url });
          const back = new URL(at.searchParams.get('redirect_uri')!);
          back.search = new URLSearchParams({ code, state }).toString();
          res.writeHead(302, { location: back.href }).end();
          return;
        }
        const through = await fetch(`${issuer.url}${at.pathname}`, {
          method: req.method!,
          ...(body ? { body, headers: { 'content-type': req.headers['content-type']! } } : {}),
        });
        res
          .writeHead(through.status, { 'content-type': 'application/json' })
          .end(await through.text());
      })();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    url,
    who,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await issuer.close();
    },
  };
}
