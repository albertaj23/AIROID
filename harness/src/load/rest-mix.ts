/**
 * The REST mix for the load run (TST-002): autocannon requests that do what the two real clients
 * do, in a fixed rotation per connection:
 *
 *   list devices with state, get a device, execute a command, get a device, list events
 *
 * Requests alternate between the two session styles (ADR-0003): Bearer (android) and the session
 * cookie with a matching Origin on state-changing requests (web). Every command carries a fresh
 * idempotency key (one key per user action, API_GUIDE). Values come from a seeded RNG.
 *
 * Latency is recorded per route from autocannon's own per-request timing (the `response` event,
 * which follows the request's `onResponse` synchronously on the same client, so the route set in
 * onResponse identifies the request).
 */
import type { Capability, CommandRequest } from '@nexus/contracts';
import { API_PREFIX } from '@nexus/contracts';
import { randomInt } from './stats.js';

export const ROUTES = ['listDevices', 'getDevice', 'command', 'listEvents'] as const;
export type Route = (typeof ROUTES)[number];

/** The rotation each autocannon connection walks through. */
export const MIX: readonly Route[] = [
  'listDevices',
  'getDevice',
  'command',
  'getDevice',
  'listEvents',
];

export interface MixDevice {
  id: string;
  capabilities: readonly Capability[];
}

export interface MixAuth {
  /** Bearer token of an android-style session. */
  bearer: string;
  /** `nexus_session=<value>` of a web-style session. */
  cookie: string;
  /** The hub origin (http://127.0.0.1:<port>), sent with cookie requests that change state. */
  origin: string;
}

/** What a request looks like before autocannon encodes it. */
export interface MixRequest {
  route: Route;
  method: 'GET' | 'POST';
  path: string;
  headers: Record<string, string>;
  body?: string;
}

/** Writable capabilities a command can target (string capabilities are left out). */
export function writable(device: MixDevice): Capability[] {
  return device.capabilities.filter((c) => c.writable && c.type !== 'string');
}

/**
 * A valid command for one writable capability: toggle for booleans, an in-range on-step value for
 * numbers, a listed value for enums. Undefined when the device has nothing writable.
 */
export function commandFor(
  device: MixDevice,
  rng: () => number,
  idempotencyKey: string,
): CommandRequest | undefined {
  const caps = writable(device);
  if (caps.length === 0) return undefined;
  const cap = caps[randomInt(rng, 0, caps.length - 1)] as Capability;
  switch (cap.type) {
    case 'boolean':
      return { type: 'toggle', capability: cap.name, idempotencyKey };
    case 'enum': {
      const value = cap.values[randomInt(rng, 0, cap.values.length - 1)] as string;
      return { type: 'set', capability: cap.name, value, idempotencyKey };
    }
    case 'integer':
    case 'number': {
      const { min, max } = cap;
      const step = cap.step ?? (cap.type === 'integer' ? 1 : undefined);
      let value: number;
      if (step !== undefined) {
        const steps = Math.floor((max - min) / step);
        value = Number((min + randomInt(rng, 0, steps) * step).toFixed(6));
      } else {
        value = Number((min + rng() * (max - min)).toFixed(2));
      }
      return { type: 'set', capability: cap.name, value, idempotencyKey };
    }
    default:
      return undefined;
  }
}

/** Builds the next request for `route`. `n` is a global request counter (auth style, key). */
export function buildRequest(
  route: Route,
  n: number,
  ctx: {
    devices: readonly MixDevice[];
    commandable: readonly MixDevice[];
    auth: MixAuth;
    rng: () => number;
    runId: string;
  },
): MixRequest {
  const web = n % 2 === 1;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (web) headers.cookie = ctx.auth.cookie;
  else headers.authorization = `Bearer ${ctx.auth.bearer}`;
  const pick = (list: readonly MixDevice[]) =>
    list[randomInt(ctx.rng, 0, list.length - 1)] as MixDevice;
  switch (route) {
    case 'listDevices':
      return { route, method: 'GET', path: `${API_PREFIX}/devices?include=state`, headers };
    case 'getDevice':
      return {
        route,
        method: 'GET',
        path: `${API_PREFIX}/devices/${pick(ctx.devices).id}`,
        headers,
      };
    case 'listEvents':
      return { route, method: 'GET', path: `${API_PREFIX}/events?limit=50`, headers };
    case 'command': {
      const dev = pick(ctx.commandable);
      const key = `load-${ctx.runId}-${n}`;
      const cmd = commandFor(dev, ctx.rng, key);
      if (!cmd) throw new Error(`device ${dev.id} has no writable capability`);
      headers['content-type'] = 'application/json';
      if (web) headers.origin = ctx.auth.origin;
      return {
        route,
        method: 'POST',
        path: `${API_PREFIX}/devices/${dev.id}/commands`,
        headers,
        body: JSON.stringify(cmd),
      };
    }
  }
}

/** Per-route results collected while autocannon runs. */
export interface RouteStats {
  latencies: number[];
  statuses: Map<number, number>;
}

export interface MixCollector {
  byRoute: Map<Route, RouteStats>;
  /** Every command the hub answered 2xx: id, device and final status. */
  commands: Array<{ id: string; deviceId: string; status: string; httpStatus: number }>;
  /** Commands answered 2xx whose record is not `succeeded` (failed, timed_out, pending). */
  commandFailures: number;
  /** A few non-2xx answers, for diagnosis. */
  errorSamples: string[];
}

export function newCollector(): MixCollector {
  return {
    byRoute: new Map(ROUTES.map((r) => [r, { latencies: [], statuses: new Map() }])),
    commands: [],
    commandFailures: 0,
    errorSamples: [],
  };
}

/** Records one answered request (called from autocannon's onResponse). */
export function recordResponse(c: MixCollector, route: Route, status: number, body: string): void {
  if (status < 200 || status >= 300) {
    if (c.errorSamples.length < 10) c.errorSamples.push(`${route} ${status} ${body.slice(0, 200)}`);
    return;
  }
  if (route !== 'command') return;
  try {
    const rec = JSON.parse(body) as { id?: string; deviceId?: string; status?: string };
    if (typeof rec.id !== 'string' || typeof rec.deviceId !== 'string') throw new Error('no id');
    c.commands.push({
      id: rec.id,
      deviceId: rec.deviceId,
      status: String(rec.status),
      httpStatus: status,
    });
    if (rec.status !== 'succeeded') {
      c.commandFailures++;
      if (c.errorSamples.length < 10)
        c.errorSamples.push(`command ${status} status=${String(rec.status)}`);
    }
  } catch {
    c.commandFailures++;
    if (c.errorSamples.length < 10)
      c.errorSamples.push(`command ${status} unreadable body ${body.slice(0, 200)}`);
  }
}

/** Records one latency sample (called from autocannon's `response` event). */
export function recordLatency(c: MixCollector, route: Route, status: number, ms: number): void {
  const s = c.byRoute.get(route);
  if (!s) return;
  s.latencies.push(ms);
  s.statuses.set(status, (s.statuses.get(status) ?? 0) + 1);
}
