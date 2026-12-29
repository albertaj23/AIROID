/**
 * TST-001 chaos scenarios (G10): a real production hub, a client behind the fault proxy.
 *
 *  - a stalled (half-open) WebSocket is found by the heartbeat; the client reconnects and resyncs;
 *  - drop / reset in the middle of an event stream: reconnect, subscribe, snapshot, converge, and
 *    no stale version applied (a delayed snapshot that is older than the events is ignored);
 *  - a command whose HTTP response is lost (or whose connection is reset in flight) is retried
 *    with the same idempotencyKey and runs exactly once;
 *  - Wi-Fi flap: repeated network loss (loud and silent) and recovery; the client converges.
 *
 * The hub heartbeat is 1 s here (NEXUS_WS_HEARTBEAT_MS, minimum allowed) so stalls are detected
 * quickly. Every wait is on a specific event with a timeout.
 */
import { randomBytes } from 'node:crypto';
import { CommandPage, CommandRecord, DeviceState } from '@nexus/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ChaosClient, monotonicViolations } from '../../src/chaos/client.js';
import {
  Observer,
  command,
  converge,
  createLight,
  newToken,
  rawRequest,
  startChaosHub,
  wrongContent,
  type ChaosHub,
} from '../../src/chaos/fixtures.js';
import { FaultProxy } from '../../src/chaos/proxy.js';

const HEARTBEAT_MS = 1000;
let base: ChaosHub;
let token: string;
let observer: Observer;
const perTest: Array<() => Promise<void> | void> = [];

beforeAll(async () => {
  base = await startChaosHub({ NEXUS_WS_HEARTBEAT_MS: String(HEARTBEAT_MS) });
  token = await newToken(base);
  observer = await Observer.open(base);
});

afterEach(async () => {
  for (const f of perTest.splice(0).reverse()) await f();
});

afterAll(async () => {
  observer?.close();
  expect(observer?.conn.errors ?? []).toEqual([]);
  expect(base?.hub.netViolations() ?? []).toEqual([]);
  await base?.hub.dispose();
});

async function proxied(name: string) {
  const proxy = await FaultProxy.forUrl(base.hub.url);
  const client = new ChaosClient({ name, baseUrl: proxy.url, token });
  perTest.push(
    () => proxy.close(),
    () => client.stop(),
  );
  await client.start();
  return { proxy, client };
}

/** The soundness checks every scenario ends with. */
function expectSound(client: ChaosClient) {
  expect(client.contractErrors, 'contract violations').toEqual([]);
  expect(monotonicViolations(client.applied), 'stale versions applied').toEqual([]);
  expect(wrongContent(client, observer), 'applied states that the hub never had').toEqual([]);
}

const brightnessOf = (client: ChaosClient, id: string) =>
  client.devices.get(id)?.state?.reported.brightness;

describe('chaos: network faults between a client and the hub (TST-001)', () => {
  it('[NFR-REL-02][FR-RT-03][FR-RT-04] a stalled WebSocket is detected by the heartbeat; the client reconnects and resyncs', async () => {
    const light = await createLight(base.api, 'Chaos Stall Light');
    const { proxy, client } = await proxied('stall');
    const ws = proxy.websockets();
    expect(ws).toHaveLength(1);
    const from = client.mark();
    const pfrom = proxy.mark();
    const bootId = client.bootId;

    ws[0]!.stall();
    const stalledAt = performance.now();
    // A change the stalled client cannot see as an event: it must come back through the resync.
    await command(base.api, light.id, { type: 'set', capability: 'brightness', value: 42 });

    const dead = await client.next('heartbeat-timeout', from, 4 * HEARTBEAT_MS);
    expect(dead.at - stalledAt, 'detected within 2 heartbeats + 1 s').toBeLessThan(
      2 * HEARTBEAT_MS + 1000,
    );
    expect(dead.silentMs).toBeGreaterThanOrEqual(2 * HEARTBEAT_MS - 50);
    // The stalled socket never closed on the client side: only the heartbeat could tell.
    expect(client.events.slice(from).some((e) => e.kind === 'closed')).toBe(false);

    const synced = await client.next('synced', from, 4000);
    expect(synced.conn).toBeGreaterThan(dead.conn);
    await converge(client, base.api);
    expect(brightnessOf(client, light.id)).toBe(42);
    expect(client.bootId).toBe(bootId);
    expect(client.count('cache-cleared')).toBe(0);

    // The hub, too, drops the half-open socket by its own heartbeat (≤ 3 intervals after the stall).
    const gone = await proxy.waitFor(
      (e) => e.kind === 'upstream-closed' && e.conn === ws[0]!.id,
      'the hub dropping the stalled socket',
      4 * HEARTBEAT_MS,
      pfrom,
    );
    expect(gone.at - stalledAt).toBeLessThan(3 * HEARTBEAT_MS + 1000);
    expectSound(client);
  });

  it.each(['drop', 'reset'] as const)(
    '[NFR-REL-02][FR-RT-04][FR-RT-05] %s in the middle of an event stream: reconnect, subscribe, snapshot, converge; a stale snapshot is ignored',
    async (fault) => {
      const a = await createLight(base.api, `Chaos ${fault} A`);
      const b = await createLight(base.api, `Chaos ${fault} B`);
      const { proxy, client } = await proxied(fault);
      // REST through the proxy is slow (the WS is not): after the reconnect, the snapshot is
      // older than the events that overtake it, and must not overwrite them.
      proxy.onClassified((c) => {
        if (c.kind === 'http') c.latency(250);
      });

      let stop = false;
      let sent = 0;
      const burst = (async () => {
        while (!stop) {
          sent++;
          const target = sent % 2 ? a : b;
          await command(base.api, target.id, {
            type: 'set',
            capability: 'brightness',
            value: sent % 101,
          });
        }
      })();

      try {
        await client.until(
          () => client.applied.filter((x) => x.source === 'event').length >= 10,
          '10 events applied',
          5000,
        );
        const from = client.mark();
        if (fault === 'drop') proxy.drop();
        else proxy.reset();
        const closed = await client.next('closed', from, 2000);
        expect(closed.code).toBe(1006);
        const synced = await client.next('synced', from, 5000);
        // Keep the stream going a little after the resync, then stop.
        const after = sent;
        await client.until(() => sent >= after + 5, '5 more commands', 5000);
        expect(synced.conn).toBeGreaterThan(closed.conn);
      } finally {
        stop = true;
        await burst;
      }

      await converge(client, base.api);
      expect(client.count('cache-cleared')).toBe(0);
      expectSound(client);
      // The delayed snapshot was older than events already applied: ignored, not applied.
      const staleSnapshots = client.staleIgnored.filter((s) => s.source === 'snapshot');
      expect(staleSnapshots.length, 'stale snapshot entries ignored').toBeGreaterThan(0);
    },
  );

  it('[FR-CMD-01][NFR-REL-02][CCR-REV-001] a command whose response is lost is retried with the same key and runs exactly once', async () => {
    const light = await createLight(base.api, 'Chaos Lost Response', { power: false });
    const proxy = await FaultProxy.forUrl(base.hub.url);
    perTest.push(() => proxy.close());
    const key = `chaos-${randomBytes(8).toString('hex')}`;
    const path = `/api/v1/devices/${light.id}/commands`;
    const body = { type: 'toggle', capability: 'power', idempotencyKey: key };
    const from = observer.conn.received.length;

    proxy.cut('down'); // the request reaches the hub; its response never comes back
    await expect(
      rawRequest(proxy.url, 'POST', path, { token, body, timeoutMs: 1500 }),
    ).rejects.toThrow(/no response within 1500 ms/);
    const lostConn = proxy.history.at(-1)!;
    expect(lostConn.discarded.down).toBeGreaterThan(0);
    const result = await observer.conn.waitFor(
      (m) =>
        m.type === 'command:result' &&
        (m.data as { command: CommandRecord }).command.idempotencyKey === key,
      'the lost command executed on the hub',
      2000,
      from,
    );
    const executed = (result.data as { command: CommandRecord }).command;

    proxy.pass(); // network fine again: the client's automatic retry, same key
    const retry = await rawRequest(proxy.url, 'POST', path, { token, body, timeoutMs: 3000 });
    expect(retry.status).toBe(200);
    const record = CommandRecord.parse(JSON.parse(retry.body));
    expect(record.id).toBe(executed.id);
    expect(record.status).toBe('succeeded');
    expect(record.completedAt).toBe(executed.completedAt);

    // Exactly one execution: one stored command, power flipped once.
    const page = await base.api.get(`/devices/${light.id}/commands?limit=50`, CommandPage);
    expect(page.items.filter((c) => c.idempotencyKey === key)).toHaveLength(1);
    expect(page.items).toHaveLength(1);
    const flips = observer.conn.received
      .slice(from)
      .filter(
        (m) =>
          m.type === 'device:updated' &&
          (m.data as { state: DeviceState; changed: string[] }).state.deviceId === light.id &&
          (m.data as { changed: string[] }).changed.includes('power'),
      );
    expect(flips).toHaveLength(1);
  });

  it('[FR-CMD-01][NFR-REL-02][CCR-REV-001] a connection reset while the command is in flight: the retry joins the same execution', async () => {
    const light = await createLight(base.api, 'Chaos Reset In Flight', {
      power: false,
      latencyMs: 1500,
    });
    const proxy = await FaultProxy.forUrl(base.hub.url);
    perTest.push(() => proxy.close());
    const key = `chaos-${randomBytes(8).toString('hex')}`;
    const path = `/api/v1/devices/${light.id}/commands`;
    const body = { type: 'toggle', capability: 'power', idempotencyKey: key };
    const from = observer.conn.received.length;

    const first = rawRequest(proxy.url, 'POST', path, { token, body, timeoutMs: 5000 });
    // The hub accepted it (desired is set) and the adapter is working: now the connection dies.
    await observer.conn.waitFor(
      (m) =>
        m.type === 'device:updated' &&
        (m.data as { state: DeviceState }).state.deviceId === light.id &&
        (m.data as { state: DeviceState }).state.desired.power === true,
      'the command pending at the adapter',
      2000,
      from,
    );
    proxy.reset();
    await expect(first).rejects.toThrow(/ECONNRESET|socket hang up/);

    const retry = await rawRequest(proxy.url, 'POST', path, { token, body, timeoutMs: 5000 });
    expect(retry.status).toBe(200);
    const record = CommandRecord.parse(JSON.parse(retry.body));
    expect(record.status).toBe('succeeded');

    const results = observer.conn.received
      .slice(from)
      .filter(
        (m) =>
          m.type === 'command:result' &&
          (m.data as { command: CommandRecord }).command.deviceId === light.id,
      );
    expect(results).toHaveLength(1);
    expect((results[0]!.data as { command: CommandRecord }).command.id).toBe(record.id);
    const page = await base.api.get(`/devices/${light.id}/commands?limit=50`, CommandPage);
    expect(page.items).toHaveLength(1);
    const state = await base.api.get(`/devices/${light.id}/state`, DeviceState);
    expect(state.reported.power).toBe(true);
    expect(state.desired).toEqual({});
  });

  it('[NFR-REL-02][NFR-REL-03][FR-RT-04] Wi-Fi flap: repeated loss and recovery (loud and silent), the client converges every time', async () => {
    const light = await createLight(base.api, 'Chaos Flap Light');
    const { proxy, client } = await proxied('flap');
    const bootId = client.bootId;
    const cycles = ['loud', 'loud', 'silent', 'loud', 'silent', 'loud'] as const;

    for (const [i, kind] of cycles.entries()) {
      const from = client.mark();
      const value = (i + 1) * 10;
      if (kind === 'loud') {
        // Radio off with an error: live connections reset, new ones refused.
        proxy.down();
        await client.next('closed', from, 2000);
      } else {
        // Radio gone silently: nothing closes; only the heartbeat notices.
        proxy.refuse().stall();
        await client.next('heartbeat-timeout', from, 4 * HEARTBEAT_MS);
      }
      await command(base.api, light.id, { type: 'set', capability: 'brightness', value });
      await client.next('connect-failed', from, 3000); // it keeps trying while the network is down
      proxy.up();
      await client.next('synced', from, 5000);
      await converge(client, base.api);
      expect(brightnessOf(client, light.id), `cycle ${i + 1} (${kind})`).toBe(value);
    }

    expect(client.bootId).toBe(bootId);
    expect(client.count('cache-cleared')).toBe(0);
    expect(client.count('synced')).toBe(cycles.length + 1);
    expectSound(client);
  });
});
