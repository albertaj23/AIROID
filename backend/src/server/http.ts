/**
 * Shared HTTP foundation (Wave 2 prep, coordinator-owned):
 *  - zod validation/serialization against the contract schemas,
 *  - one error format { error: ErrorBody } for every failure (NexusError, validation, 404, 429, 500),
 *  - `route(scope, operationId, handler)`: registers a route exactly as declared in contracts ROUTES.
 */
import { isIP } from 'node:net';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import {
  serializerCompiler,
  validatorCompiler,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import { API_PREFIX, ROUTES, type ErrorBody, type RouteDef } from '@nexus/contracts';
import { actingAs } from '../core/actor.js';
import { isNexusError, NexusError } from '../core/errors.js';
import { sessionOf, type AccessService } from '../modules/access/index.js';
import type { HostedConfig } from './config.js';

declare module 'fastify' {
  interface FastifyInstance {
    nexusHosted: HostedConfig | undefined;
  }
}

export type OperationId = (typeof ROUTES)[number]['operationId'];

export interface HttpServerOptions {
  logger?: boolean | { level: string };
  /** Trust X-Forwarded-* (off: the hub is reached directly on the LAN). */
  trustProxy?: boolean;
  /**
   * Host names (from the Host header, without port) accepted besides IP literals and localhost.
   * LAN mode adds the mDNS name; DNS names not listed are refused (DNS rebinding, TST-003-F12).
   */
  allowedHostNames?: () => Iterable<string>;
  /** The online hub (ADR-0018): only its public host, HSTS, and the proxy's client address. */
  hosted?: HostedConfig | undefined;
}

export const HSTS = 'max-age=31536000';
/** Hosts that may ask for health and nothing else: the platform's check and the container. */
const HEALTH_HOSTS = new Set(['healthcheck.railway.app', 'localhost']);

/** The online rule: the public host, whatever its capitals or a spelled-out default port. */
export function hostedHostAllowed(
  req: { headers: { host?: string }; method: string; url: string },
  publicHost: string,
): boolean {
  const { host } = req.headers;
  if (!host || !/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return false;
  const lower = host.toLowerCase();
  if (lower === publicHost || lower === `${publicHost}:443`) return true;
  return (
    (req.method === 'GET' || req.method === 'HEAD') &&
    req.url.split('?')[0] === `${API_PREFIX}/health` &&
    HEALTH_HOSTS.has(hostNameOf(lower)!)
  );
}

/** IPv6 by /64, which one home or phone holds whole; an IPv4-mapped address as its IPv4. */
function addressBucket(address: string): string {
  const bare = address.split('%')[0]!;
  if (isIP(bare) !== 6) return bare;
  const [head, tail] = new URL(`http://[${bare}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  if (groups.slice(0, 5).every((g) => g === '0') && groups[5] === 'ffff') {
    const [a, b] = [parseInt(groups[6]!, 16), parseInt(groups[7]!, 16)];
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * The key of every address limit. At home: the socket's address, and no header changes it. Online:
 * the proxy's `X-Real-IP`; without a usable one, the proxy's own address, so that everyone shares
 * one limit and no one gets none.
 */
export function clientIp(req: FastifyRequest): string {
  const socket = req.socket.remoteAddress ?? '';
  if (!req.server.nexusHosted) return socket;
  const real = req.headers['x-real-ip'];
  return addressBucket(typeof real === 'string' && isIP(real) !== 0 ? real : socket);
}

/**
 * Baseline security headers (TST-003-F5). The dashboard loads only same-origin scripts and
 * styles (no inline script); images may be data: URLs (pairing QR codes); `connect-src 'self'`
 * covers the same-origin WebSocket.
 */
export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
    "connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'none'; " +
    "form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
};

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** Hostname part of a Host header ("[::1]:3000" → "::1", "hub.local:3000" → "hub.local"). */
export function hostNameOf(host: string | undefined): string | undefined {
  if (!host) return undefined;
  const m = /^\[([^\]]+)\](?::\d+)?$/.exec(host);
  if (m) return m[1]!.toLowerCase();
  const i = host.lastIndexOf(':');
  return (i >= 0 && host.indexOf(':') === i ? host.slice(0, i) : host).toLowerCase();
}

/**
 * DNS-rebinding guard (TST-003-F12): a page on attacker.example that re-resolves its name to
 * 127.0.0.1 still sends `Host: attacker.example`. IP literals and localhost can't be rebound, so
 * they're always accepted; any other name must be listed (LAN mode lists the mDNS name).
 */
export function hostAllowed(host: string | undefined, extra: Iterable<string> = []): boolean {
  const name = hostNameOf(host);
  if (!name) return false;
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  // mDNS names resolve only on the local network, so a remote page can't rebind one.
  if (name.endsWith('.local')) return true;
  if (IPV4.test(name) || name.includes(':')) return true; // IPv4 or IPv6 literal
  for (const n of extra) if (n.toLowerCase() === name) return true;
  return false;
}

const errorReply = (reply: FastifyReply, status: number, body: ErrorBody) =>
  reply.code(status).send({ error: body });

export async function createHttpServer(opts: HttpServerOptions = {}): Promise<FastifyInstance> {
  const { hosted } = opts;
  const app = Fastify({
    logger: opts.logger
      ? {
          ...(typeof opts.logger === 'object' ? opts.logger : {}),
          // Never log query strings: a token wrongly put in a URL must not reach the log (F10).
          // Join, reset and verify links carry their token in the path (ADR-0014): redact it too.
          serializers: {
            req: (req: { method: string; url: string; id: string }) => ({
              method: req.method,
              url: req.url.split('?')[0]!.replace(/^\/(join|reset|verify)\/.*/, '/$1/[redacted]'),
              id: req.id,
            }),
          },
        }
      : false,
    trustProxy: opts.trustProxy ?? false,
    bodyLimit: 256 * 1024,
    // A request whose head or body never ends is given up on. Not WebSockets, nor slow answers.
    requestTimeout: 30_000,
    genReqId: (() => {
      let n = 0;
      return () => `req-${(++n).toString(36)}`;
    })(),
    // Router-level refusals (bad percent-encoding, …) use the contract envelope too (F3).
    frameworkErrors: (err, req, reply) =>
      // These skip every hook, so the header the online hub always sends is set here.
      errorReply(hosted ? reply.header('strict-transport-security', HSTS) : reply, 400, {
        code: 'VALIDATION_FAILED',
        message: err.message || 'Bad request',
        requestId: String(req.id),
      }),
  });
  app.decorate('nexusHosted', hosted);
  const extraHosts = opts.allowedHostNames ?? (() => []);
  app.addHook('onRequest', async (req, reply) => {
    const allowed = hosted
      ? hostedHostAllowed(req, hosted.publicHost)
      : hostAllowed(req.headers.host, extraHosts());
    if (!allowed)
      return errorReply(reply, 403, {
        code: 'FORBIDDEN',
        message: 'Host not allowed',
        requestId: String(req.id),
      });
  });
  // A refused WebSocket upgrade has no server left to close its socket: a caller could collect
  // them on a public hub, and they hold up the shutdown.
  if (hosted)
    app.addHook('onResponse', async (req) => {
      const { upgrade, socket } = req.raw as typeof req.raw & { upgrade?: boolean };
      if (upgrade) socket.end(() => socket.destroy());
    });
  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS))
      if (!reply.hasHeader(k)) reply.header(k, v);
    if (hosted) reply.header('strict-transport-security', HSTS);
    if (req.url.startsWith(API_PREFIX) && !reply.hasHeader('cache-control'))
      reply.header('cache-control', 'no-store');
    return payload;
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(cookie);
  // Routes opt in with `config: { rateLimit: { max, timeWindow } }` (login uses it).
  await app.register(rateLimit, {
    global: false,
    keyGenerator: clientIp,
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429,
      error: {
        code: 'RATE_LIMITED',
        message: `Too many requests; retry in ${Math.ceil(ctx.ttl / 1000)} s`,
      },
    }),
  });

  app.setErrorHandler((err: FastifyError, req: FastifyRequest, reply: FastifyReply) => {
    const requestId = String(req.id);
    if (isNexusError(err)) return errorReply(reply, err.httpStatus, err.toBody(requestId));
    if (err.validation) {
      const issues = err.validation.map((v) => ({
        path: `${err.validationContext ?? ''}${v.instancePath ?? ''}`.replace(/\//g, '.'),
        message: v.message ?? 'invalid',
      }));
      return errorReply(reply, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Request is invalid',
        details: { issues },
        requestId,
      });
    }
    if (err.statusCode === 429) {
      // The rate-limit plugin throws the object built by errorResponseBuilder (F9).
      const built = (err as unknown as { error?: { message?: string } }).error?.message;
      return errorReply(reply, 429, {
        code: 'RATE_LIMITED',
        message: built || err.message || 'Too many requests',
        requestId,
      });
    }
    if (
      err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ||
      err.code === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
      err.statusCode === 400
    ) {
      return errorReply(reply, 400, { code: 'VALIDATION_FAILED', message: err.message, requestId });
    }
    if (err.statusCode === 413)
      return errorReply(reply, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Request body too large',
        requestId,
      });
    if (isResponseSerializationError(err)) {
      req.log.error({ err }, 'response violates the contract schema');
    } else {
      req.log.error({ err }, 'unhandled error');
    }
    return errorReply(reply, 500, {
      code: 'INTERNAL',
      message: 'Internal server error',
      requestId,
    });
  });
  return app;
}

/** JSON 404 for unknown API routes (the SPA fallback for non-API paths is added in app.ts). */
export function apiNotFound(req: FastifyRequest, reply: FastifyReply) {
  return errorReply(reply, 404, {
    code: 'NOT_FOUND',
    message: `No route ${req.method} ${req.url.split('?')[0]}`,
    requestId: String(req.id),
  });
}

export function routeDef(operationId: OperationId): RouteDef {
  const def = ROUTES.find((r) => r.operationId === operationId);
  if (!def) throw new Error(`unknown operationId ${operationId}`);
  return def;
}

/**
 * Registers a contract route. Params, query and body are validated with the contract schemas
 * before the handler runs (so casting req.body to the contract type is safe), and the response is
 * validated against the contract response schema for the status code sent.
 *
 *   route(scope, 'createDevice', async (req, reply) => { reply.code(201); return device; });
 *
 * Routes the contract marks `admin` answer 403 to everyone but the hub owner, and routes marked
 * `manage: 'network'` to accounts that administer no network, before anything is validated
 * (ADR-0015): a route-level hook, so it runs after the scope's authentication. A managed route
 * needs `extra.access`; its handler still checks the object it names.
 */
export function route(
  scope: FastifyInstance,
  operationId: OperationId,
  handler: (req: FastifyRequest, reply: FastifyReply) => unknown,
  extra: { config?: Record<string, unknown>; access?: AccessService } = {},
): void {
  const def = routeDef(operationId);
  const { access } = extra;
  if (def.manage && !access) throw new Error(`${operationId} is managed: pass the access service`);
  const refuse = def.admin
    ? (req: FastifyRequest) => sessionOf(req).user.role !== 'admin'
    : def.manage
      ? // A copy, so nothing read before the body arrived is reused by the handler (access caches
        // per session object).
        (req: FastifyRequest) => access!.managedNetworkIds({ user: sessionOf(req).user }).size === 0
      : undefined;
  const response: Record<number, unknown> = {};
  for (const [status, schema] of Object.entries(def.responses))
    if (schema) response[Number(status)] = schema;
  scope.route({
    method: def.method,
    url: `${API_PREFIX}${def.path}`,
    schema: {
      ...(def.params ? { params: def.params } : {}),
      ...(def.query ? { querystring: def.query } : {}),
      ...(def.body ? { body: def.body } : {}),
      response,
    },
    ...(extra.config ? { config: extra.config } : {}),
    ...(refuse
      ? {
          onRequest: async (req: FastifyRequest) => {
            if (refuse(req)) throw new NexusError('FORBIDDEN', 'Only an admin can do this');
          },
        }
      : {}),
    // What a signed-in person causes while the handler starts is logged with their name.
    handler: ((req: FastifyRequest, reply: FastifyReply) =>
      actingAs(req.auth?.user.id, () => handler(req, reply))) as never,
  });
}
