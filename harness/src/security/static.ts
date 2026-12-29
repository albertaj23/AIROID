/**
 * TST-003: probes for the integrated web server (SRS §6.4, NFR-SEC-05): path traversal out of
 * web/dist, API paths falling through to the SPA, and the security headers on responses.
 *
 * Requests go over a raw socket (`rawHttp`) so no client library normalises `..`, `%2e`, `\` or
 * NUL bytes away before the hub sees them.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** Sends one HTTP/1.1 request with `target` exactly as given; resolves when the server closes. */
export function rawHttp(
  host: string,
  port: number,
  target: string,
  opts: { method?: string; headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, host);
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`${target}: no response within ${opts.timeoutMs ?? 5000} ms`));
    }, opts.timeoutMs ?? 5000);
    const head = [
      `${opts.method ?? 'GET'} ${target} HTTP/1.1`,
      `Host: ${host}:${port}`,
      ...Object.entries(opts.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
      'Connection: close',
      '',
      '',
    ].join('\r\n');
    sock.on('data', (d: Buffer) => chunks.push(d));
    sock.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    sock.on('end', () => {
      clearTimeout(timer);
      const all = Buffer.concat(chunks);
      const sep = all.indexOf('\r\n\r\n');
      const headText = all.subarray(0, sep < 0 ? all.length : sep).toString('latin1');
      const [statusLine, ...lines] = headText.split('\r\n');
      const m = /^HTTP\/1\.[01] (\d{3})/.exec(statusLine ?? '');
      if (!m) return reject(new Error(`${target}: not an HTTP response: ${headText.slice(0, 80)}`));
      const headers: Record<string, string> = {};
      for (const l of lines) {
        const i = l.indexOf(':');
        if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
      }
      resolve({
        status: Number(m[1]),
        headers,
        body: sep < 0 ? Buffer.alloc(0) : all.subarray(sep + 4),
      });
    });
    sock.write(head);
  });
}

/**
 * A fake built dashboard for the hub to serve (NEXUS_WEB_DIST), with a secret file next to it and
 * the hub's own data dir as its parent, so a traversal that works would reach the secret or the
 * SQLite database.
 */
export interface WebRoot {
  dist: string;
  index: string;
  asset: string;
  secret: string;
}

export function makeWebRoot(parent: string, secretMarker: string): WebRoot {
  const dist = path.join(parent, 'web-dist');
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  const index = '<!doctype html><title>nexus</title><div id="root"></div>';
  const asset = 'console.log("nexus asset");';
  fs.writeFileSync(path.join(dist, 'index.html'), index);
  fs.writeFileSync(path.join(dist, 'assets', 'app.js'), asset);
  fs.writeFileSync(path.join(parent, 'secret.txt'), secretMarker);
  fs.writeFileSync(path.join(dist, '.secret-dotfile'), secretMarker);
  return { dist, index, asset, secret: secretMarker };
}

/** Request targets that try to leave web/dist (raw: sent byte for byte). */
export const TRAVERSAL_TARGETS: readonly string[] = [
  '/../secret.txt',
  '/../../secret.txt',
  '/assets/../../secret.txt',
  '/%2e%2e/secret.txt',
  '/%2E%2E/secret.txt',
  '/%2e%2e%2fsecret.txt',
  '/assets/%2e%2e/%2e%2e/secret.txt',
  '/assets/..%2f..%2fsecret.txt',
  '/assets/..%2F..%2Fsecret.txt',
  '/%252e%252e/secret.txt',
  '/%252e%252e%252fsecret.txt',
  '/..\\secret.txt',
  '/assets\\..\\..\\secret.txt',
  '/..%5csecret.txt',
  '/assets/..%5c..%5csecret.txt',
  '/%c0%ae%c0%ae/secret.txt',
  '/%c0%ae%c0%ae%c0%afsecret.txt',
  '/.%2e/secret.txt',
  '/....//secret.txt',
  '/..;/secret.txt',
  '/index.html%00/../../secret.txt',
  '/%00../secret.txt',
  '/secret.txt%00.html',
  '/assets/app.js%00../../secret.txt',
  '/../nexus.db',
  '/%2e%2e/nexus.db',
  '/..%2fnexus.db',
  '/../nexus.db-wal',
  '//secret.txt',
  '/%2fetc%2fpasswd',
  '//etc/passwd',
  '/../../../../../../../../etc/passwd',
  '/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/passwd',
  '/.secret-dotfile',
  '/assets/../.secret-dotfile',
  '/api/../../secret.txt',
  '/api/v1/../../../secret.txt',
];

/** API-looking targets that must answer JSON (never the SPA's index.html). */
export const API_TARGETS: readonly string[] = [
  '/api/',
  '/api/v1',
  '/api/v1/',
  '/api/v1/nope',
  '/api/v2/devices',
  '/api/v1/devices/',
  '/api/v1/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0001/nope',
  '/api/v1/../v1/nope',
  '/api/v1/health/../nope',
  '/api/v1/index.html',
  '/api/index.html',
  '/api/v1/ws/x',
];

/** Things a traversal must never return. */
export function leaked(body: Buffer, root: WebRoot): string | undefined {
  const text = body.toString('latin1');
  if (text.includes(root.secret)) return 'secret marker';
  if (text.startsWith('SQLite format 3')) return 'SQLite database';
  if (/^root:.*:0:0:/m.test(text)) return '/etc/passwd';
  return undefined;
}

/** Security headers a browser-facing response should carry (OWASP secure headers baseline). */
export const RECOMMENDED_HEADERS = {
  'x-content-type-options': (v: string | undefined) => v === 'nosniff',
  'content-security-policy': (v: string | undefined) => v !== undefined && v.length > 0,
  'frame-protection': (_v: string | undefined, h: Record<string, string>) =>
    /^(deny|sameorigin)$/i.test(h['x-frame-options'] ?? '') ||
    /frame-ancestors/i.test(h['content-security-policy'] ?? ''),
  'referrer-policy': (v: string | undefined) => v !== undefined,
} as const;

/** Names of RECOMMENDED_HEADERS a response lacks. */
export function missingSecurityHeaders(headers: Record<string, string>): string[] {
  return Object.entries(RECOMMENDED_HEADERS)
    .filter(([name, ok]) => !ok(headers[name], headers))
    .map(([name]) => name);
}
