/**
 * CSRF defence for cookie-authenticated requests (ADR-0003): a state-changing request whose
 * Origin names another host than the request's Host header is refused.
 */
export const STATE_CHANGING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

const DEFAULT_PORT: Record<string, string> = { 'http:': '80', 'https:': '443' };

/**
 * The one Origin rule, for cookie writes, Bearer requests and WebSocket upgrades. Online the
 * public address is the only origin: neither the request's Host nor a forwarded header counts.
 */
export function originAllowed(
  origin: string,
  req: { headers: { host?: string | undefined }; protocol: string },
  hosted: { origin: string } | undefined,
): boolean {
  return hosted
    ? origin.toLowerCase() === hosted.origin
    : originMatchesHost(origin, req.headers.host, req.protocol);
}

/**
 * True when `origin` (the Origin header) points at the same host and port as `host` (the Host
 * header). Default ports are normalised, so "http://hub" matches "hub:80". An opaque origin
 * ("null"), an unparsable value or a missing Host never matches.
 */
export function originMatchesHost(
  origin: string,
  host: string | undefined,
  protocol: string,
): boolean {
  if (!host) return false;
  let o: URL;
  let h: URL;
  try {
    o = new URL(origin);
    h = new URL(`${protocol}://${host}`);
  } catch {
    return false;
  }
  if (!(o.protocol in DEFAULT_PORT)) return false;
  // Same scheme too: https://hub:3000 is not the origin of an http hub on :3000 (TST-003-F2).
  if (o.protocol !== h.protocol) return false;
  const oPort = o.port || DEFAULT_PORT[o.protocol];
  const hPort = h.port || DEFAULT_PORT[h.protocol] || '';
  return o.hostname.toLowerCase() === h.hostname.toLowerCase() && oPort === hPort;
}
