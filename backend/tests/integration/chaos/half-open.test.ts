/**
 * TST-001 chaos, in process: the real composition root on a FakeClock, with WebSocket clients
 * behind the harness fault proxy (harness/src/chaos/proxy.ts). The hub's heartbeat is the only
 * timer that matters here, so it is driven tick by tick; nothing sleeps.
 *
 *  - a half-open (stalled) connection is terminated after 2 missed heartbeats, while a healthy
 *    connection through the same proxy survives and keeps getting events;
 *  - a one-way cut (the client's frames are lost, the hub's still arrive) is found the same way,
 *    and since the hub → client path works, the client learns it was dropped.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../src/core/clock.js';
import { MAX_MISSED_HEARTBEATS } from '../../../src/websocket/index.js';
import { FaultProxy } from '../../../../harness/src/chaos/proxy.js';
import { connect, startHub, until, type Hub, type TestClient } from '../ws/helpers.js';

const HEARTBEAT_MS = 15_000;
const cleanup: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function setup() {
  const clock = new FakeClock('2026-12-23T10:00:00.000Z');
  const hub: Hub = await startHub({ clock, config: { wsHeartbeatMs: HEARTBEAT_MS } });
  cleanup.push(() => hub.close());
  const proxy = await FaultProxy.forUrl(hub.base);
  cleanup.push(() => proxy.close());
  const token = await hub.login('android');
  const open = async (): Promise<TestClient> => {
    const from = proxy.mark();
    const c = await connect(`${proxy.url.replace('http', 'ws')}/api/v1/ws`, { bearer: token });
    cleanup.push(() => c.ws.terminate());
    await c.hello();
    await proxy.waitFor((e) => e.kind === 'sniffed', 'proxied socket', 2000, from);
    return c;
  };
  return { clock, hub, proxy, open, token };
}

const countPings = (c: TestClient) => {
  const n = { pings: 0 };
  c.ws.on('ping', () => n.pings++);
  return n;
};

describe('chaos: half-open connections and the hub heartbeat (TST-001)', () => {
  it('[NFR-REL-02] a stalled (half-open) connection is dropped after 2 missed heartbeats; a healthy one survives', async () => {
    const { clock, hub, proxy, open, token } = await setup();
    const stalled = await open();
    const stalledConn = proxy.websockets()[0]!;
    const healthy = await open();
    healthy.subscribe('all');
    await healthy.roundTrip('ready');
    const pings = countPings(healthy);
    expect(hub.ws.stats().connections).toBe(2);

    stalledConn.stall();
    for (let i = 1; i <= MAX_MISSED_HEARTBEATS; i++) {
      clock.advance(HEARTBEAT_MS);
      // The healthy client got tick i's ping, so the hub has processed tick i for every socket.
      await until(() => pings.pings === i, `ping ${i}`);
      await healthy.roundTrip(`t${i}`);
      expect(hub.ws.stats().connections, `after tick ${i}`).toBe(2);
    }
    const from = proxy.mark();
    clock.advance(HEARTBEAT_MS);
    await proxy.waitFor(
      (e) => e.kind === 'upstream-closed' && e.conn === stalledConn.id,
      'the hub terminating the stalled socket',
      2000,
      from,
    );
    expect(hub.ws.stats().connections).toBe(1);
    // Half-open: the stalled client was never told.
    expect(stalled.ws.readyState).toBe(stalled.ws.OPEN);

    // The healthy client still gets realtime events.
    const profiles = (await (await hub.api(token, 'GET', '/simulator/profiles')).json()) as {
      items: Array<Record<string, unknown> & { profile: string }>;
    };
    const light = profiles.items.find((p) => p.profile === 'light')!;
    const created = await hub.api(token, 'POST', '/devices', {
      name: 'Half-open survivor',
      type: light.type,
      connection: 'simulator',
      capabilities: light.capabilities,
      adapterConfig: light.defaultConfig,
      initialState: light.defaultState,
    });
    expect(created.status).toBe(201);
    await healthy.waitFor('device:created', (m) => m.data.device.name === 'Half-open survivor');
    expect(healthy.violations).toEqual([]);
  });

  it('[NFR-REL-02] a one-way cut (client frames lost) is dropped by the heartbeat, and the client sees the close', async () => {
    const { clock, hub, proxy, open } = await setup();
    const client = await open();
    const conn = proxy.websockets()[0]!;
    const pings = countPings(client);
    conn.cut('up'); // pongs and messages from the client are lost; the hub's frames still arrive

    for (let i = 1; i <= MAX_MISSED_HEARTBEATS; i++) {
      clock.advance(HEARTBEAT_MS);
      await until(() => pings.pings === i, `ping ${i} still arrives`);
      expect(hub.ws.stats().connections).toBe(1);
    }
    clock.advance(HEARTBEAT_MS);
    const closed = await client.closed;
    expect(closed.code).toBe(1006); // terminated: no close handshake
    expect(hub.ws.stats().connections).toBe(0);
    expect(client.violations).toEqual([]);
  });
});
