/**
 * WebSocket hub (BE-008; FR-RT-01…05, NFR-PERF-02/03, NFR-REL-02, ADR-0003, ADR-0004).
 *
 *   GET /api/v1/ws — authenticated during the upgrade (cookie or Bearer); 401/403 never open a socket.
 *
 * Per connection: `server:hello` first, then `seq` counts up by exactly 1 on every message sent.
 * Device, group and command messages flow only after `client:subscribe` (subscribe, then
 * snapshot: ADR-0004); `server:status` and `pong` are sent regardless. See mapping.ts for the
 * domain event → message table and the hub-wide version guard (FR-RT-05).
 *
 * Heartbeat (one hub timer on the injected Clock, every config.wsHeartbeatMs): each connection is
 * pinged; any frame from the client (pong, message) counts as traffic; after 2 ticks without any
 * the connection is terminated. The same tick re-checks the session (read-only: an open socket
 * does not slide the session's expiry), so a logged-out, revoked or expired session is closed
 * with 4001. A send buffer over `maxBufferedBytes` closes with 4008. A connection the hub closes is
 * terminated TERMINATE_AFTER_MS later if the handshake has not finished (a peer that reads nothing).
 * An upgrade over the account's or the hub's limit of open sockets answers 429.
 * Access (ADR-0015, networks): a connection only gets messages about the networks it administers
 * and about the devices and groups granted to it elsewhere; being the hub owner adds nothing. When
 * that changes (membership, role, user groups, a device moving group, a granted group deleted) the
 * connection gets `access.changed` and the client must resnapshot.
 *
 * Incoming frames over config.wsMaxPayloadBytes close with 1009 (enforced by ws `maxPayload`).
 * Malformed client messages close with 4002; well-formed messages of an unknown type are ignored.
 */
import fastifyWebsocket, { type WebSocket } from '@fastify/websocket';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ClientMessage, PROTOCOL_VERSION, WS_CLOSE, WS_PATH } from '@nexus/contracts';
import type { DomainEvent } from '../core/bus.js';
import type { TimerHandle } from '../core/clock.js';
import { NexusError } from '../core/errors.js';
import { createAccess } from '../modules/access/index.js';
import type { AuthContext, AuthServices } from '../modules/auth/index.js';
import { hashToken, originAllowed, sessionCookieName } from '../modules/auth/index.js';
import type { ModuleDeps, NexusModule } from '../server/deps.js';
import { VersionGuard, toOutgoing, type Outgoing, type OutgoingBody } from './mapping.js';

export { toOutgoing, VersionGuard } from './mapping.js';

/** ADR-0004: a consumer whose send buffer is over this is closed with 4008. */
export const DEFAULT_MAX_BUFFERED_BYTES = 256 * 1024;
/** Open sockets, ones still closing included. An account in no network gets the small share. */
export const MAX_SOCKETS_PER_ACCOUNT = 10;
export const MAX_SOCKETS_WITHOUT_NETWORK = 3;
export const MAX_SOCKETS = 300;
export const TERMINATE_AFTER_MS = 2000;
/** "Try again later": for an upgrade that lost the race for the last place. */
const TRY_AGAIN_LATER = 1013;
/** Close handshakes get this long on shutdown before the remaining sockets are terminated. */
export const DEFAULT_SHUTDOWN_GRACE_MS = 1000;
/** Ticks without any client traffic before a connection is considered dead (ADR-0004). */
export const MAX_MISSED_HEARTBEATS = 2;

const CLIENT_TYPES = new Set(['client:subscribe', 'client:ping']);
const OPEN = 1;
const CLOSED = 3;

export interface WebSocketHubCollaborators {
  auth: Pick<AuthServices, 'authenticateToken'>;
  /** This server start's bootId (createNexusApp). */
  bootId: string;
  maxBufferedBytes?: number;
  shutdownGraceMs?: number;
}

export interface WebSocketHubStats {
  /** Open, tracked connections (a connection being closed no longer counts). */
  connections: number;
  /** Sockets not yet fully closed, including ones in their close handshake. */
  sockets: number;
}

export type WebSocketHub = NexusModule & { stats(): WebSocketHubStats };

interface Connection {
  id: string;
  socket: WebSocket;
  /** sha256 of the session token (the raw token is not kept). */
  tokenHash: string;
  via: AuthContext['via'];
  sessionId: string;
  seq: number;
  /** 'none' until the first client:subscribe. */
  scope: 'none' | 'all' | Set<string>;
  missed: number;
  userId: string;
  view: View;
}

/** What one connection may see (ADR-0015). */
interface View {
  /** Networks it administers: everything in them. */
  managed: Set<string>;
  /** Every visible device group, and those of them in administered networks. */
  groups: Set<string>;
  own: Set<string>;
  /** Devices seen through a grant, in networks it does not administer. */
  devices: Set<string>;
  /** Networks whose activity it may see (ADR-0020). */
  activity: Set<string>;
  /** Account role, network names, roles, states and activity switches, as last told the client. */
  memberships: string;
}

const sameSet = (a: Set<string>, b: Set<string>) =>
  a.size === b.size && [...a].every((x) => b.has(x));

interface UpgradeAuth {
  token: string;
  ctx: AuthContext;
}

const unauthenticated = (message = 'Authentication required') =>
  new NexusError('UNAUTHENTICATED', message);

const toBuffer = (data: Buffer | ArrayBuffer | Buffer[]): Buffer =>
  Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);

export function createWebSocketHub(
  deps: ModuleDeps,
  collab: WebSocketHubCollaborators,
): WebSocketHub {
  const { bus, clock, log, config, repos } = deps;
  const { auth, bootId } = collab;
  const maxBuffered = collab.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  const graceMs = collab.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS;

  const connections = new Set<Connection>();
  /** Every socket until its 'close' event (also those already being closed), and its account. */
  const sockets = new Map<WebSocket, string>();
  const upgrades = new WeakMap<FastifyRequest, UpgradeAuth>();
  const guard = new VersionGuard();
  const access = createAccess(repos);
  let nextConn = 0;
  let heartbeat: TimerHandle | undefined;
  let unsubscribe: (() => void) | undefined;
  let closing = false;
  /** The network module already announced shutdown (server.status shutting_down) on the bus. */
  let announced = false;

  // ---- limits ----

  const atLimit = (userId: string): boolean => {
    if (sockets.size >= MAX_SOCKETS) return true;
    let mine = 0;
    for (const id of sockets.values()) if (id === userId) mine++;
    if (mine < MAX_SOCKETS_WITHOUT_NETWORK) return false;
    const inNetwork =
      repos.users.get(userId)?.role === 'admin' ||
      repos.networks.membershipsOf(userId).some((m) => m.status === 'active');
    return !inNetwork || mine >= MAX_SOCKETS_PER_ACCOUNT;
  };

  // ---- sending ----

  const terminateLater = (socket: WebSocket) => {
    if (socket.readyState === CLOSED) return;
    const timer = clock.setTimeout(() => socket.terminate(), TERMINATE_AFTER_MS);
    socket.once('close', () => clock.clearTimeout(timer));
  };

  const closeSocket = (socket: WebSocket, code: number, reason: string) => {
    try {
      socket.close(code, reason);
    } catch {
      socket.terminate();
      return;
    }
    terminateLater(socket);
  };

  const drop = (c: Connection, code: number, reason: string) => {
    if (!connections.delete(c)) return;
    log.info({ connection: c.id, code, reason }, 'websocket closed by server');
    closeSocket(c.socket, code, reason);
  };

  const send = (c: Connection, body: OutgoingBody): void => {
    if (!connections.has(c) || c.socket.readyState !== OPEN) return;
    if (c.socket.bufferedAmount > maxBuffered) {
      drop(c, WS_CLOSE.slowConsumer, 'slow consumer');
      return;
    }
    c.seq += 1;
    // Envelope key order as in the contract: type, id, ts, seq, bootId, data.
    const frame = {
      type: body.type,
      id: `${c.id}.${c.seq}`,
      ts: clock.nowIso(),
      seq: c.seq,
      bootId,
      data: body.data,
    };
    c.socket.send(JSON.stringify(frame));
  };

  const wants = (c: Connection, out: Outgoing): boolean => {
    if (out.always) return true;
    if (c.scope === 'none') return false;
    if (c.scope === 'all' || out.deviceId === undefined) return true;
    return c.scope.has(out.deviceId);
  };

  // ---- access (ADR-0015) ----

  /** A fresh session object each time: nothing cached from before a change. */
  const sessionFor = (userId: string) => ({
    user: { id: userId, role: repos.users.get(userId)?.role ?? ('member' as const) },
  });

  const viewOf = (userId: string): View => {
    const session = sessionFor(userId);
    const managed = new Set(access.managedNetworkIds(session));
    const { networks = [] } = access.accessOf(session);
    const groups = new Set(access.visibleGroupIds(session));
    return {
      managed,
      groups,
      own: new Set([...groups].filter((g) => managed.has(repos.groups.get(g)!.networkId!))),
      devices: new Set(access.grantedDeviceIds(session)),
      activity: new Set(
        networks.map((n) => n.id).filter((id) => access.canSeeActivity(session, id)),
      ),
      // The account role grants nothing here, but a client re-reads /auth/me when it changes.
      memberships: JSON.stringify([
        session.user.role,
        networks.map((n) => [
          n,
          repos.networks.get(n.id)?.activityAccess,
          access.canSeeActivity(session, n.id),
        ]),
      ]),
    };
  };

  const sendAccessChanged = (c: Connection) => {
    send(c, { type: 'access.changed', data: { access: access.accessOf(sessionFor(c.userId)) } });
  };

  /** Recomputes a connection's view; tells the client when it differs. */
  const refresh = (c: Connection) => {
    const next = viewOf(c.userId);
    const same =
      next.memberships === c.view.memberships &&
      sameSet(next.groups, c.view.groups) &&
      sameSet(next.devices, c.view.devices);
    c.view = next;
    if (!same) sendAccessChanged(c);
  };

  /** Where a message's device is, read once per event. */
  interface Placed {
    network(): string | undefined;
    group(): string | undefined;
  }
  const placed = (deviceId: string): Placed => {
    let network: { id: string | undefined } | undefined;
    let group: { id: string | undefined } | undefined;
    return {
      // A removed device's late command results belong where its history does.
      network: () =>
        (network ??= {
          id: repos.devices.networkIdOf(deviceId) ?? repos.commands.networkOfDevice(deviceId),
        }).id,
      group: () => (group ??= { id: repos.devices.groupIdOf(deviceId) }).id,
    };
  };

  /**
   * Whether this connection may get the message about `e`, updating its view on the way. The
   * device's group is read from storage, which already holds the new membership when the first
   * event of a change is published, so nothing about a device that left is ever sent.
   */
  const permits = (
    c: Connection,
    e: DomainEvent,
    out: Outgoing,
    where: Placed | undefined,
  ): boolean => {
    if (out.always) return true;
    if (e.type === 'group.changed') {
      const network = e.group?.networkId;
      if (network !== undefined && c.view.managed.has(network)) {
        c.view.groups.add(e.groupId);
        c.view.own.add(e.groupId);
      }
      const visible = c.view.groups.has(e.groupId);
      // A deleted group of an administered network leaves the view without `access.changed`.
      if (e.deleted && c.view.own.delete(e.groupId)) c.view.groups.delete(e.groupId);
      return visible;
    }
    if (out.deviceId === undefined || !where) return false;
    // Gone from storage: decided by where it was and by what the connection could see until now.
    if (e.type === 'device.deleted')
      return c.view.devices.delete(out.deviceId) || c.view.managed.has(e.device.networkId!);
    const network = where.network();
    if (network !== undefined && c.view.managed.has(network)) return true;
    // ADR-0020: another person's result is history; your own is not.
    if (
      e.type === 'command.completed' &&
      e.command.actor?.id !== c.userId &&
      !(network !== undefined && c.view.activity.has(network))
    )
      return false;
    const groupId = where.group();
    const visible = groupId !== undefined && c.view.groups.has(groupId);
    if (visible && e.type === 'device.created') c.view.devices.add(out.deviceId);
    return visible;
  };

  const fanOut = (e: DomainEvent) => {
    if (e.type === 'session.revoked') {
      // Logout in this process: close that session's sockets now (CCR-BE-008-1). Revocations made
      // elsewhere (the CLI's password reset) are still caught by the heartbeat re-check.
      for (const c of [...connections])
        if (c.sessionId === e.sessionId) drop(c, WS_CLOSE.unauthenticated, 'session revoked');
      return;
    }
    if (e.type === 'access.updated') {
      for (const c of [...connections]) if (!e.userIds || e.userIds.includes(c.userId)) refresh(c);
      return;
    }
    if (e.type === 'device.moved') {
      // A move between two granted groups changes nothing for that connection.
      const visible = e.toGroupId;
      const network = repos.devices.networkIdOf(e.deviceId);
      for (const c of [...connections]) {
        if (network !== undefined && c.view.managed.has(network)) continue;
        const now = visible !== undefined && c.view.groups.has(visible);
        if (now === c.view.devices.has(e.deviceId)) continue;
        if (now) c.view.devices.add(e.deviceId);
        else c.view.devices.delete(e.deviceId);
        sendAccessChanged(c);
      }
      return;
    }
    if (e.type === 'server.status') announced = e.status === 'shutting_down';
    const out = toOutgoing(e);
    // Whether the deleted group was one a connection saw through a grant, before permits() runs.
    const lost =
      e.type === 'group.changed' && e.deleted
        ? [...connections].filter((c) => !c.view.own.has(e.groupId))
        : [];
    if (out && guard.admit(e)) {
      const where = out.deviceId === undefined ? undefined : placed(out.deviceId);
      for (const c of [...connections])
        if (permits(c, e, out, where) && wants(c, out)) send(c, out.body);
    }
    // Deleting a device group removes its grants: members who had it lose it.
    for (const c of lost) refresh(c);
  };

  // ---- incoming ----

  const onMessage = (c: Connection, data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    c.missed = 0;
    if (isBinary) return drop(c, WS_CLOSE.protocolError, 'binary frames are not supported');
    let obj: unknown;
    try {
      obj = JSON.parse(toBuffer(data).toString('utf8'));
    } catch {
      return drop(c, WS_CLOSE.protocolError, 'invalid JSON');
    }
    const parsed = ClientMessage.safeParse(obj);
    if (!parsed.success) {
      const type = (obj as { type?: unknown } | null)?.type;
      if (typeof type === 'string' && !CLIENT_TYPES.has(type)) {
        // Forward compatibility: a newer client's message type is ignored, not fatal.
        log.debug({ connection: c.id, type }, 'unknown client message ignored');
        return;
      }
      return drop(c, WS_CLOSE.protocolError, 'invalid client message');
    }
    const msg = parsed.data;
    if (msg.type === 'client:subscribe') {
      const { scope } = msg.data;
      c.scope = scope === 'all' ? 'all' : new Set(scope.deviceIds);
      return;
    }
    send(c, {
      type: 'pong',
      data: msg.data.nonce !== undefined ? { nonce: msg.data.nonce } : {},
    });
  };

  // ---- heartbeat + session re-check ----

  const sessionStillValid = (c: Connection): boolean => {
    try {
      // Same rule as the auth module (ADR-0003): not revoked, not expired, user still exists.
      // Read-only on purpose: heartbeats are not user activity and must not slide the expiry.
      const s = repos.sessions.findByTokenHash(c.tokenHash);
      return (
        s !== undefined &&
        !s.revokedAt &&
        Date.parse(s.expiresAt) > clock.now().getTime() &&
        repos.users.get(s.userId) !== undefined
      );
    } catch (err) {
      log.error({ err, connection: c.id }, 'websocket session check failed');
      return true; // a storage hiccup is not a logout; the next tick checks again
    }
  };

  const tick = () => {
    heartbeat = undefined;
    for (const c of [...connections]) {
      if (c.missed >= MAX_MISSED_HEARTBEATS) {
        connections.delete(c);
        log.info({ connection: c.id }, 'websocket dropped: no heartbeat');
        c.socket.terminate();
        continue;
      }
      if (!sessionStillValid(c)) {
        drop(c, WS_CLOSE.unauthenticated, 'session expired or revoked');
        continue;
      }
      if (c.socket.bufferedAmount > maxBuffered) {
        drop(c, WS_CLOSE.slowConsumer, 'slow consumer');
        continue;
      }
      c.missed += 1;
      try {
        c.socket.ping();
      } catch {
        /* the socket is closing; its close event removes it */
      }
    }
    if (!closing) heartbeat = clock.setTimeout(tick, config.wsHeartbeatMs);
  };

  const stopHeartbeat = () => {
    if (heartbeat !== undefined) clock.clearTimeout(heartbeat);
    heartbeat = undefined;
  };

  // ---- upgrade ----

  /** Runs before the handshake: a thrown error becomes an HTTP 401/403 and no socket opens. */
  const authenticateUpgrade = async (req: FastifyRequest) => {
    const header = req.headers.authorization;
    let token: string | undefined;
    let via: AuthContext['via'];
    if (header !== undefined) {
      const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
      if (!m) throw unauthenticated('Malformed Authorization header');
      token = m[1];
      via = 'bearer';
    } else {
      token = req.cookies[sessionCookieName(config.hosted)];
      via = 'cookie';
    }
    if (!token) throw unauthenticated();
    // Cross-site WebSocket hijacking: a browser attaches the cookie to any page's upgrade, so a
    // cookie upgrade must name this host as its Origin. A Bearer client (Android) may omit it,
    // but one it does send must match. Checked before the session is resolved (no touch).
    const origin = req.headers.origin;
    const originOk = origin !== undefined && originAllowed(origin, req, config.hosted);
    if (via === 'cookie' ? !originOk : origin !== undefined && !originOk)
      throw new NexusError('FORBIDDEN', 'Cross-origin WebSocket upgrade refused');
    const ctx = auth.authenticateToken(token, via);
    if (atLimit(ctx.user.id))
      throw new NexusError('RATE_LIMITED', 'Too many live connections; try again later');
    upgrades.set(req, { token, ctx });
  };

  const onConnection = (socket: WebSocket, req: FastifyRequest) => {
    const up = upgrades.get(req);
    upgrades.delete(req);
    // Asked again here: upgrades that arrived together all passed the first time.
    const full = up !== undefined && atLimit(up.ctx.user.id);
    sockets.set(socket, up?.ctx.user.id ?? '');
    socket.on('close', () => {
      sockets.delete(socket);
      for (const c of connections) if (c.socket === socket) connections.delete(c);
    });
    if (!up) return closeSocket(socket, WS_CLOSE.unauthenticated, 'unauthenticated');
    if (closing) return closeSocket(socket, WS_CLOSE.shuttingDown, 'server shutting down');
    if (full) return closeSocket(socket, TRY_AGAIN_LATER, 'too many connections');
    const c: Connection = {
      id: `c${(++nextConn).toString(36)}`,
      socket,
      tokenHash: hashToken(up.token),
      via: up.ctx.via,
      sessionId: up.ctx.session.id,
      seq: 0,
      scope: 'none',
      missed: 0,
      userId: up.ctx.user.id,
      view: viewOf(up.ctx.user.id),
    };
    connections.add(c);
    socket.on('message', (data, isBinary) => onMessage(c, data, isBinary));
    socket.on('pong', () => {
      c.missed = 0;
    });
    log.info({ connection: c.id, via: c.via, sessionId: c.sessionId }, 'websocket connected');
    send(c, {
      type: 'server:hello',
      data: {
        protocolVersion: PROTOCOL_VERSION,
        serverTime: clock.nowIso(),
        heartbeatMs: config.wsHeartbeatMs,
      },
    });
  };

  // ---- shutdown ----

  const shutdown = async (scope: FastifyInstance) => {
    closing = true;
    stopHeartbeat();
    for (const c of [...connections]) {
      if (!announced) send(c, { type: 'server:status', data: { status: 'shutting_down' } });
      drop(c, WS_CLOSE.shuttingDown, 'server shutting down');
    }
    const pending = [...sockets.keys()].filter((s) => s.readyState !== CLOSED);
    if (pending.length > 0) {
      await new Promise<void>((resolve) => {
        let left = pending.length;
        const grace = clock.setTimeout(() => {
          for (const s of pending) s.terminate();
        }, graceMs);
        for (const s of pending)
          s.once('close', () => {
            if (--left === 0) {
              clock.clearTimeout(grace);
              resolve();
            }
          });
      });
    }
    await new Promise<void>((resolve) => scope.websocketServer.close(() => resolve()));
  };

  const plainHttp = async (_req: FastifyRequest, reply: FastifyReply) =>
    reply
      .code(426)
      .header('upgrade', 'websocket')
      .send({
        error: { code: 'VALIDATION_FAILED', message: 'WebSocket upgrade required' },
      });

  return {
    name: 'websocket',
    stats: () => ({ connections: connections.size, sockets: sockets.size }),
    publicRoutes: async (app) => {
      // Own encapsulated scope: the ws plugin's hooks wrap only this route.
      await app.register(async (scope) => {
        await scope.register(fastifyWebsocket, {
          options: { maxPayload: config.wsMaxPayloadBytes, perMessageDeflate: false },
          // Default would terminate() at once; an oversized frame (1009) already started a clean
          // close, so only sockets that are still open are torn down.
          errorHandler: (err, socket) => {
            log.warn({ err: err.message }, 'websocket error');
            if (socket.readyState === OPEN) socket.terminate();
            else terminateLater(socket);
          },
          preClose: () => shutdown(scope),
        });
        scope.route({
          method: 'GET',
          url: WS_PATH,
          onRequest: authenticateUpgrade,
          handler: plainHttp,
          wsHandler: onConnection,
        });
      });
    },
    start: async () => {
      closing = false;
      unsubscribe = bus.subscribe(fanOut);
      heartbeat = clock.setTimeout(tick, config.wsHeartbeatMs);
    },
    stop: async () => {
      closing = true;
      stopHeartbeat();
      unsubscribe?.();
      unsubscribe = undefined;
      for (const s of sockets.keys()) s.terminate();
    },
  };
}
