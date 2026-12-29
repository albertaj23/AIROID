/**
 * Pairing link and terminal QR code (BE-010, owner review).
 *
 * The link is `nexus://connect?url=<encodeURIComponent(http://ip:port)>` and carries the hub URL
 * ONLY: never a token, username or any other secret. The QR code is rendered offline by `uqr`.
 */
import { renderUnicodeCompact } from 'uqr';

export const CONNECT_LINK_PREFIX = 'nexus://connect?url=';

/**
 * Normalises a hub URL to `scheme://host[:port]` and refuses anything that could smuggle data into
 * the link: credentials, a path, a query string or a fragment. Throws on invalid input.
 */
export function hubOrigin(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Not a valid hub URL: ${JSON.stringify(url)}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new Error(`Hub URL must be http(s), got ${u.protocol}`);
  if (!u.hostname) throw new Error('Hub URL must have a host');
  if (u.username || u.password) throw new Error('Hub URL must not contain credentials');
  if (u.pathname !== '/' || u.search || u.hash || /[?#]/.test(url))
    throw new Error('Hub URL must not contain a path, query or fragment');
  return u.origin;
}

/** `nexus://connect?url=<url-encoded origin>` — the URL only. */
export function buildConnectLink(url: string): string {
  return `${CONNECT_LINK_PREFIX}${encodeURIComponent(hubOrigin(url))}`;
}

export interface QrRenderOptions {
  /** Wrap each row in ANSI white-on-black so the code scans on light and dark terminals. */
  ansi?: boolean;
}

/** Terminal QR code (half-block characters) for {@link buildConnectLink}(url). */
export function renderConnectQr(url: string, opts: QrRenderOptions = {}): string {
  const text = renderUnicodeCompact(buildConnectLink(url), { ecc: 'M', border: 2 });
  if (!opts.ansi) return text;
  return text
    .split('\n')
    .map((row) => `\x1b[37;40m${row}\x1b[0m`)
    .join('\n');
}
