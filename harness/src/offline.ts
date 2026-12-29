/**
 * Offline request recorder for Playwright (HAR-002; AC10, NFR-REL-01, EXECUTION_PLAN §4.7).
 *
 * `recordOffline(context)` routes every request of a browser context: loopback requests go
 * through, anything else is aborted (as if the machine had no internet) and recorded. WebSockets
 * are recorded too. It also records loopback resource loads that failed or answered >= 400, so a
 * missing bundled asset (font, icon) is caught as well. This checks real requests the browser
 * made, not URL-like strings in the bundle.
 */
import type { BrowserContext, Request } from '@playwright/test';
import { isLoopbackHost } from './net-guard.js';

export interface BlockedRequest {
  phase: string;
  url: string;
  resourceType: string;
  /** URL of the frame/page that issued it. */
  from: string;
}
export interface BrokenAsset {
  phase: string;
  url: string;
  resourceType: string;
  status: number | 'failed';
  detail?: string;
}

/** Resource types that are assets of the app (not API calls, which may legitimately be 4xx). */
const ASSET_TYPES = new Set([
  'document',
  'script',
  'stylesheet',
  'font',
  'image',
  'media',
  'manifest',
]);

/** True when a URL points at the local machine (http(s)/ws(s) on a loopback host, or data:/blob:). */
export function isLocalUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return true;
  return isLoopbackHost(u.hostname);
}

export interface OfflineRecorder {
  /** Label for requests recorded from now on (e.g. the page being scanned). */
  phase: string;
  readonly blocked: BlockedRequest[];
  readonly broken: BrokenAsset[];
  /** Loopback requests that went through, by resource type. */
  readonly allowed: Map<string, number>;
  /** Serve a fixed HTML body for one loopback URL (used by the scanner's self-test). */
  fulfill(url: string, html: string): void;
}

function frameUrl(req: Request): string {
  try {
    return req.frame().url();
  } catch {
    return '';
  }
}

export async function recordOffline(context: BrowserContext): Promise<OfflineRecorder> {
  const fixed = new Map<string, string>();
  const rec: OfflineRecorder = {
    phase: 'start',
    blocked: [],
    broken: [],
    allowed: new Map(),
    fulfill: (url, html) => fixed.set(url, html),
  };
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    const html = fixed.get(url);
    if (html !== undefined)
      return route.fulfill({ status: 200, contentType: 'text/html', body: html });
    if (!isLocalUrl(url)) {
      rec.blocked.push({
        phase: rec.phase,
        url,
        resourceType: req.resourceType(),
        from: frameUrl(req),
      });
      return route.abort('internetdisconnected');
    }
    rec.allowed.set(req.resourceType(), (rec.allowed.get(req.resourceType()) ?? 0) + 1);
    return route.continue();
  });
  // WebSockets are not seen by route(): block and record non-loopback ones separately.
  await context.routeWebSocket(
    (u) => !isLocalUrl(u.href),
    (ws) => {
      rec.blocked.push({ phase: rec.phase, url: ws.url(), resourceType: 'websocket', from: '' });
      ws.close({ code: 1011, reason: 'offline scan: non-loopback WebSocket blocked' });
    },
  );
  context.on('requestfailed', (req) => {
    if (!isLocalUrl(req.url()) || !ASSET_TYPES.has(req.resourceType())) return;
    // a navigation that cancels an in-flight load is not a missing asset
    if (req.failure()?.errorText === 'net::ERR_ABORTED') return;
    rec.broken.push({
      phase: rec.phase,
      url: req.url(),
      resourceType: req.resourceType(),
      status: 'failed',
      detail: req.failure()?.errorText,
    });
  });
  context.on('response', (res) => {
    const req = res.request();
    if (!isLocalUrl(req.url()) || !ASSET_TYPES.has(req.resourceType())) return;
    if (res.status() >= 400)
      rec.broken.push({
        phase: rec.phase,
        url: req.url(),
        resourceType: req.resourceType(),
        status: res.status(),
      });
  });
  return rec;
}
