/**
 * Network guard (HAR-002; AC10, NFR-REL-01, NFR-SEC-07, ADR-0006): while installed, any attempt to
 * reach a host that is not loopback fails loudly.
 *
 * What it patches (process-wide, idempotent):
 *  - `net.Socket.prototype.connect`: every TCP client goes through it (`net.connect`,
 *    `net.createConnection`, `tls.connect`, `http(s).request`, `http2.connect`, undici's `fetch`
 *    and the global `WebSocket`). Unix-socket paths are allowed.
 *  - `dgram.Socket.prototype.send` / `.connect`: UDP (e.g. mDNS multicast) to non-loopback hosts.
 *  - `globalThis.fetch`: checked up front, so a blocked fetch rejects with a clear message instead
 *    of undici's generic "fetch failed".
 *
 * Allowed: 127.0.0.0/8, ::1, ::ffff:127.x, `localhost` and `*.localhost`, plus `allowHosts`.
 * Any other host name is blocked before DNS, even if it would resolve to loopback.
 *
 * A violation throws a `NetGuardError` at the call site AND is recorded, so code that swallows the
 * error is still caught by `assertClean()` (the Vitest setup calls it after every test).
 *
 * Uses: `harness/src/net-guard.setup.ts` (Vitest setupFiles), the smoke and offline-scan runners
 * (`installNetGuard()` at the top), and the hub child process: `node --import <this file>` with
 * `NEXUS_NET_GUARD=1` installs it at startup and prints `NET-GUARD VIOLATION …` to stderr (see
 * `startHub({ netGuard: true })`).
 *
 * This file must stay loadable by plain `node` (type stripping): node builtins only, no relative
 * imports, erasable TypeScript syntax only.
 */
import dgram from 'node:dgram';
import net from 'node:net';

export interface NetViolation {
  /** Which API was used: "socket.connect", "dgram.send", "dgram.connect" or "fetch". */
  api: string;
  host: string;
  port?: number | undefined;
  stack?: string | undefined;
}

export interface NetGuardOptions {
  /** Extra hosts (exact, case-insensitive) that may be reached, e.g. "224.0.0.251" for mDNS. */
  allowHosts?: string[];
  /** Called for every violation (after it is recorded), e.g. to log it. */
  onViolation?: (v: NetViolation) => void;
}

export interface NetGuard {
  /** Violations recorded since install or the last `assertClean()` / `reset()`. */
  readonly violations: NetViolation[];
  /** Throws a NetGuardError listing every recorded violation, then clears the list. */
  assertClean(): void;
  reset(): void;
  /** Restores the original functions. */
  uninstall(): void;
}

export class NetGuardError extends Error {
  readonly violation: NetViolation;
  constructor(v: NetViolation) {
    super(
      `net-guard: blocked non-loopback ${v.api} to ${v.host}${v.port !== undefined ? `:${v.port}` : ''} ` +
        '(Nexus must work offline: AC10, NFR-REL-01)',
    );
    this.name = 'NetGuardError';
    this.violation = v;
  }
}

/** True for loopback IP literals and localhost names (the only hosts the guard allows by default). */
export function isLoopbackHost(rawHost: string): boolean {
  let host = rawHost.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  const v4 = host.startsWith('::ffff:') ? host.slice(7) : host;
  if (net.isIPv4(v4)) return v4.split('.')[0] === '127';
  return false;
}

interface GuardState {
  allow: Set<string>;
  violations: NetViolation[];
  onViolation: ((v: NetViolation) => void) | undefined;
  restore: () => void;
}

const KEY = Symbol.for('nexus.netGuard');
type GlobalWithGuard = typeof globalThis & { [KEY]?: GuardState };

function hostAllowed(s: GuardState, host: string): boolean {
  return isLoopbackHost(host) || s.allow.has(host.toLowerCase());
}

function violate(s: GuardState, v: NetViolation): never {
  const withStack = { ...v, stack: new Error('stack').stack?.split('\n').slice(2, 8).join('\n') };
  s.violations.push(withStack);
  try {
    s.onViolation?.(withStack);
  } catch {
    // a failing logger must not hide the violation
  }
  throw new NetGuardError(withStack);
}

/** Extracts {host, port, path} from the many `Socket#connect` call shapes. */
function connectTarget(args: unknown[]): { host?: string; port?: number; path?: string } {
  let first = args[0];
  // net.connect() passes the normalized [options, cb] array (marked with an internal symbol).
  if (Array.isArray(first)) first = first[0];
  if (first !== null && typeof first === 'object') {
    const o = first as { host?: unknown; port?: unknown; path?: unknown };
    if (typeof o.path === 'string' && o.path) return { path: o.path };
    return {
      host: typeof o.host === 'string' && o.host ? o.host : 'localhost',
      ...(o.port !== undefined ? { port: Number(o.port) } : {}),
    };
  }
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    const host = typeof args[1] === 'string' && args[1] ? args[1] : 'localhost';
    return { host, port: Number(first) };
  }
  if (typeof first === 'string') return { path: first };
  return { host: 'localhost' };
}

/** Extracts {host, port} from `dgram.Socket#send` arguments (undefined = connected socket). */
function sendTarget(args: unknown[]): { host?: string; port?: number } {
  // send(msg, offset, length, port, address?, cb?) or send(msg, port, address?, cb?) or send(msg, cb?)
  const withOffsets = typeof args[1] === 'number' && typeof args[2] === 'number';
  const port = withOffsets ? args[3] : args[1];
  const address = withOffsets ? args[4] : args[2];
  if (typeof port !== 'number') return {};
  return { host: typeof address === 'string' && address ? address : 'localhost', port };
}

function urlOf(input: unknown): URL | undefined {
  try {
    if (typeof input === 'string') return new URL(input);
    if (input instanceof URL) return input;
    if (input && typeof input === 'object' && 'url' in input)
      return new URL(String((input as { url: unknown }).url));
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Installs the guard for this process. Calling it again returns a handle to the same guard
 * (extra `allowHosts` are added; the first `onViolation` wins).
 */
export function installNetGuard(opts: NetGuardOptions = {}): NetGuard {
  const g = globalThis as GlobalWithGuard;
  let s = g[KEY];
  if (!s) {
    const state: GuardState = {
      allow: new Set(),
      violations: [],
      onViolation: opts.onViolation,
      restore: () => undefined,
    };
    const origConnect = net.Socket.prototype.connect;
    const origSend = dgram.Socket.prototype.send;
    const origUdpConnect = dgram.Socket.prototype.connect;
    const origFetch = globalThis.fetch;

    net.Socket.prototype.connect = function guardedConnect(
      this: net.Socket,
      ...args: unknown[]
    ): net.Socket {
      const t = connectTarget(args);
      if (t.path === undefined && t.host !== undefined && !hostAllowed(state, t.host))
        violate(state, { api: 'socket.connect', host: t.host, port: t.port });
      return (origConnect as (...a: unknown[]) => net.Socket).apply(this, args);
    } as typeof origConnect;

    dgram.Socket.prototype.send = function guardedSend(
      this: dgram.Socket,
      ...args: unknown[]
    ): void {
      const t = sendTarget(args);
      if (t.host !== undefined && !hostAllowed(state, t.host))
        violate(state, { api: 'dgram.send', host: t.host, port: t.port });
      return (origSend as (...a: unknown[]) => void).apply(this, args);
    } as typeof origSend;

    dgram.Socket.prototype.connect = function guardedUdpConnect(
      this: dgram.Socket,
      ...args: unknown[]
    ): void {
      const port = typeof args[0] === 'number' ? args[0] : undefined;
      const host = typeof args[1] === 'string' && args[1] ? args[1] : 'localhost';
      if (!hostAllowed(state, host)) violate(state, { api: 'dgram.connect', host, port });
      return (origUdpConnect as (...a: unknown[]) => void).apply(this, args);
    } as typeof origUdpConnect;

    if (typeof origFetch === 'function') {
      globalThis.fetch = function guardedFetch(input: unknown, init?: unknown) {
        const u = urlOf(input);
        if (
          u &&
          (u.protocol === 'http:' || u.protocol === 'https:') &&
          !hostAllowed(state, u.hostname)
        ) {
          try {
            violate(state, {
              api: 'fetch',
              host: u.hostname,
              port: u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80,
            });
          } catch (e) {
            return Promise.reject(e);
          }
        }
        return (origFetch as (i: unknown, n?: unknown) => Promise<Response>)(input, init);
      } as typeof fetch;
    }

    state.restore = () => {
      net.Socket.prototype.connect = origConnect;
      dgram.Socket.prototype.send = origSend;
      dgram.Socket.prototype.connect = origUdpConnect;
      if (typeof origFetch === 'function') globalThis.fetch = origFetch;
    };
    g[KEY] = state;
    s = state;
  }
  const st = s;
  for (const h of opts.allowHosts ?? []) st.allow.add(h.toLowerCase());
  return {
    get violations() {
      return st.violations;
    },
    reset() {
      st.violations.length = 0;
    },
    assertClean() {
      if (st.violations.length === 0) return;
      const list = st.violations
        .map(
          (v) =>
            `  - ${v.api} ${v.host}${v.port !== undefined ? `:${v.port}` : ''}\n${v.stack ?? ''}`,
        )
        .join('\n');
      st.violations.length = 0;
      throw new Error(`net-guard: non-loopback network access during this test:\n${list}`);
    },
    uninstall() {
      st.restore();
      delete g[KEY];
    },
  };
}

/** Marker the hub child prints on stderr for each violation (smoke checks the hub log for it). */
export const NET_GUARD_MARKER = 'NET-GUARD VIOLATION';

// `node --import harness/src/net-guard.ts` with NEXUS_NET_GUARD=1 (startHub({ netGuard: true })).
if (process.env.NEXUS_NET_GUARD === '1') {
  installNetGuard({
    allowHosts: (process.env.NEXUS_NET_GUARD_ALLOW ?? '').split(',').filter(Boolean),
    onViolation: (v) =>
      process.stderr.write(
        `${NET_GUARD_MARKER} ${v.api} ${v.host}${v.port !== undefined ? `:${v.port}` : ''}\n`,
      ),
  });
}
