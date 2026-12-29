/**
 * BE-008 time-driven behaviour with a FakeClock (the hub's only timers run on the injected Clock):
 * heartbeat / dead-connection detection, session re-check (logout, expiry), timer cleanup.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { API_PREFIX, SESSION_COOKIE, WS_CLOSE } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { hashToken } from '../../../src/modules/auth/index.js';
import { MAX_MISSED_HEARTBEATS } from '../../../src/websocket/index.js';
import { connect, startHub, until, type Hub, type TestClient } from './helpers.js';

const HEARTBEAT_MS = 15_000;
const hubs: Hub[] = [];
const clients: TestClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) {
    expect(c.violations).toEqual([]);
    await c.closeAndWait();
  }
  for (const h of hubs.splice(0)) await h.close();
});

async function setup() {
  const clock = new FakeClock('2026-12-23T10:00:00.000Z');
  const hub = await startHub({ clock, config: { wsHeartbeatMs: HEARTBEAT_MS } });
  hubs.push(hub);
  return { clock, hub };
}

const countPings = (c: TestClient) => {
  const n = { pings: 0 };
  c.ws.on('ping', () => n.pings++);
  return n;
};

describe('heartbeat', () => {
  it('[NFR-REL-02] a client that never answers is dropped after 2 missed heartbeats', async () => {
    const { clock, hub } = await setup();
    const token = await hub.login('android');
    const c = await connect(hub.wsUrl, { bearer: token, autoPong: false });
    clients.push(c);
    await c.hello();
    const n = countPings(c);
    for (let i = 1; i <= MAX_MISSED_HEARTBEATS; i++) {
      clock.advance(HEARTBEAT_MS);
      await until(() => n.pings === i, `ping ${i}`);
      expect(hub.ws.stats().connections).toBe(1);
    }
    clock.advance(HEARTBEAT_MS);
    expect((await c.closed).code).toBe(1006); // terminated, no close handshake
    expect(hub.ws.stats().connections).toBe(0);
  });

  it('[NFR-REL-02] a healthy client (pongs, or any message) stays connected across many heartbeats', async () => {
    const { clock, hub } = await setup();
    const token = await hub.login('android');
    const ponging = await connect(hub.wsUrl, { bearer: token });
    const talking = await connect(hub.wsUrl, { bearer: token, autoPong: false });
    clients.push(ponging, talking);
    await Promise.all([ponging.hello(), talking.hello()]);
    const n = countPings(ponging);
    for (let i = 1; i <= 6; i++) {
      clock.advance(HEARTBEAT_MS);
      await until(() => n.pings === i, `ping ${i}`);
      // The round trip goes after the auto-pong on the same stream, so the server saw both.
      await ponging.roundTrip(`p${i}`);
      await talking.roundTrip(`t${i}`);
    }
    expect(hub.ws.stats().connections).toBe(2);
  });
});

describe('session re-check', () => {
  it('[FR-AUTH-04] logging out closes that session’s sockets with 4001 at once (CCR-BE-008-1)', async () => {
    const { clock, hub } = await setup();
    const token = await hub.login('android');
    const other = await hub.login('android');
    const cookie = await hub.login('web');
    const a = await connect(hub.wsUrl, { bearer: token });
    const keep = await connect(hub.wsUrl, { bearer: other });
    const w = await connect(hub.wsUrl, { cookie, origin: hub.base });
    clients.push(a, keep, w);
    await Promise.all([a.hello(), keep.hello(), w.hello()]);

    expect((await hub.api(token, 'POST', '/auth/logout')).status).toBe(204);
    const webLogout = await fetch(`${hub.base}${API_PREFIX}/auth/logout`, {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}`, origin: hub.base },
    });
    expect(webLogout.status).toBe(204);

    // No heartbeat needed: the logout's session.revoked event closes the sockets immediately.
    expect((await a.closed).code).toBe(WS_CLOSE.unauthenticated);
    expect((await w.closed).code).toBe(WS_CLOSE.unauthenticated);
    await keep.roundTrip('other-session-unaffected');
    expect(hub.ws.stats().connections).toBe(1);
    clock.advance(HEARTBEAT_MS); // the heartbeat re-check leaves the valid session alone
    await keep.roundTrip('still-open');
  });

  it('[FR-AUTH-04] a revocation made outside the hub (CLI password reset) closes on the next heartbeat', async () => {
    const { clock, hub } = await setup();
    const token = await hub.login('android');
    const c = await connect(hub.wsUrl, { bearer: token });
    clients.push(c);
    await c.hello();
    const repos = hub.nexus.deps.repos;
    const s = repos.sessions.findByTokenHash(hashToken(token))!;
    repos.sessions.revokeAllForUser(s.userId, hub.nexus.deps.clock.nowIso()); // no bus event
    await c.roundTrip('still-open-until-heartbeat');
    clock.advance(HEARTBEAT_MS);
    expect((await c.closed).code).toBe(WS_CLOSE.unauthenticated);
  });

  it('[FR-AUTH-04] an expired session is closed with 4001; heartbeats do not extend it', async () => {
    const { clock, hub } = await setup();
    const token = await hub.login('android');
    const me = (await (await hub.api(token, 'GET', '/auth/me')).json()) as {
      session: { id: string };
    };
    const c = await connect(hub.wsUrl, { bearer: token });
    clients.push(c);
    await c.hello();

    const repos = hub.nexus.deps.repos;
    const hash = hashToken(token);
    const before = repos.sessions.findByTokenHash(hash)!;
    for (let i = 0; i < 8; i++) {
      clock.advance(HEARTBEAT_MS); // two minutes of heartbeats in all
      await c.roundTrip(`alive${i}`);
    }
    expect(repos.sessions.findByTokenHash(hash)!.expiresAt).toBe(before.expiresAt);

    // Expire it (as 30 idle days would), then the next tick closes the socket.
    repos.sessions.touch(me.session.id, clock.nowIso(), clock.nowIso());
    clock.advance(HEARTBEAT_MS);
    expect((await c.closed).code).toBe(WS_CLOSE.unauthenticated);
  });
});

describe('lifecycle', () => {
  it('[NFR-REL-02] closing the app leaves no hub timers or sockets behind', async () => {
    const { clock, hub } = await setup();
    const token = await hub.login('android');
    const c = await connect(hub.wsUrl, { bearer: token });
    await c.hello();
    await hub.close();
    hubs.splice(hubs.indexOf(hub), 1);
    expect((await c.closed).code).toBe(WS_CLOSE.shuttingDown);
    expect(hub.ws.stats()).toEqual({ connections: 0, sockets: 0 });
    expect(clock.pendingTimers()).toBe(0);
  });
});
