/**
 * HAR-002: the realtime test clients (src/ws.ts) against a local stub hub (`ws` + http), so they
 * are proven before the real hub (BE-008) is available. The stub follows ADR-0004 + BE-008:
 * upgrade auth (Bearer, or cookie + matching Origin), hello with seq 1, subscribe, ping/pong.
 */
import '../src/net-guard.setup.js';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket as WsSocket } from 'ws';
import { HubClient } from '../src/client.js';
import { probeUpgrade, RealtimeMirror, WsConnection, wsHeaders } from '../src/ws.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  JSON.parse(
    fs.readFileSync(path.join(here, '../../contracts/fixtures/valid', `${name}.json`), 'utf8'),
  ) as Record<string, unknown>;

const TOKEN = 'stub-token-0123456789';
const COOKIE = 'nexus_session=stub-cookie';
const snapshot = fixture('DeviceListResponse.with_state') as {
  items: Array<{ id: string; state: { version: number; reported: Record<string, unknown> } }>;
};
const DEV = snapshot.items[0]!.id;

/** Minimal hub: GET /api/v1/devices?include=state + the WebSocket endpoint. */
class StubHub {
  bootN = 1;
  readonly sockets = new Set<WsSocket>();
  private seq = new Map<WsSocket, number>();
  private server = http.createServer((req, res) => this.http(req, res));
  private wss = new WebSocketServer({ noServer: true });
  /** When set, the next frame on each socket skips a seq number (to test gap detection). */
  skipSeq = false;
  url = '';

  get bootId() {
    return `boot_01JF8Z3W5Q9V2K7M4N6P8R000${this.bootN}`;
  }

  async start() {
    this.server.on('upgrade', (req, sock, head) => this.upgrade(req, sock, head));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop() {
    for (const s of this.sockets) s.terminate();
    this.wss.close();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  /** Simulates a hub restart: every socket closes with 1001 and the bootId changes. */
  restart() {
    this.bootN++;
    for (const s of this.sockets) s.close(1001, 'restart');
  }

  send(s: WsSocket, type: string, data: unknown) {
    let seq = (this.seq.get(s) ?? 0) + 1;
    if (this.skipSeq) seq++;
    this.seq.set(s, seq);
    s.send(
      JSON.stringify({
        type,
        id: `msg_${seq}`,
        ts: '2026-12-23T10:15:31.123Z',
        seq,
        bootId: this.bootId,
        data,
      }),
    );
  }
  broadcast(type: string, data: unknown) {
    for (const s of this.sockets) this.send(s, type, data);
  }
  updated(version: number, reported: Record<string, unknown>) {
    this.broadcast('device:updated', {
      state: {
        deviceId: DEV,
        version,
        reported,
        desired: {},
        updatedAt: '2026-12-23T10:15:31.123Z',
      },
      changed: Object.keys(reported),
    });
  }

  private http(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'no' } }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(snapshot));
  }

  private upgrade(req: http.IncomingMessage, sock: Duplex, head: Buffer) {
    const reject = (status: number) => {
      sock.write(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nContent-Length: 0\r\n\r\n`);
      sock.destroy();
    };
    const origin = req.headers.origin;
    const sameOrigin = origin === `http://${req.headers.host}`;
    const bearer = req.headers.authorization === `Bearer ${TOKEN}`;
    const cookie = (req.headers.cookie ?? '').split('; ').includes(COOKIE);
    if (!bearer && !cookie) return reject(401);
    if (origin !== undefined ? !sameOrigin : !bearer) return reject(403);
    this.wss.handleUpgrade(req, sock, head, (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
      s.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as { type: string; data: { nonce?: string } };
        if (m.type === 'client:ping') this.send(s, 'pong', { nonce: m.data.nonce });
      });
      this.send(s, 'server:hello', {
        protocolVersion: 1,
        serverTime: '2026-12-23T10:15:30.123Z',
        heartbeatMs: 15000,
      });
    });
  }
}

const hub = new StubHub();
beforeAll(() => hub.start());
afterAll(() => hub.stop());
afterEach(() => {
  hub.skipSeq = false;
  for (const s of hub.sockets) s.terminate();
});

function android() {
  const c = new HubClient(hub.url);
  c.token = TOKEN;
  return c;
}
function web() {
  const c = new HubClient(hub.url);
  c.cookies.set('nexus_session', { name: 'nexus_session', value: 'stub-cookie', attributes: {} });
  return c;
}

describe('[FR-RT-01][NFR-SEC-05] probeUpgrade', () => {
  it('reports the HTTP status of the upgrade', async () => {
    expect(await probeUpgrade(hub.url, {})).toBe(401);
    expect(await probeUpgrade(hub.url, wsHeaders(web()))).toBe(101);
    expect(await probeUpgrade(hub.url, wsHeaders(web(), { origin: null }))).toBe(403);
    expect(await probeUpgrade(hub.url, wsHeaders(web(), { origin: 'http://evil.example' }))).toBe(
      403,
    );
    expect(await probeUpgrade(hub.url, wsHeaders(android()))).toBe(101);
    expect(
      await probeUpgrade(hub.url, wsHeaders(android(), { origin: 'http://evil.example' })),
    ).toBe(403);
  });
  it('builds the headers each real client sends', () => {
    expect(wsHeaders(android())).toEqual({ authorization: `Bearer ${TOKEN}` });
    expect(wsHeaders(web())).toEqual({ cookie: COOKIE, origin: hub.url });
  });
});

describe('[FR-RT-01][FR-RT-02] WsConnection', () => {
  it('connects with each auth style, gets hello, subscribes (ping barrier) and checks seq', async () => {
    for (const client of [web(), android()]) {
      const c = await WsConnection.open(hub.url, wsHeaders(client));
      const hello = await c.hello();
      expect(hello.bootId).toBe(hub.bootId);
      await c.subscribe('all');
      hub.updated(8, { power: false });
      const m = await c.waitFor((x) => x.type === 'device:updated', 'device:updated');
      expect(m.seq).toBe(3);
      expect(c.errors).toEqual([]);
      c.close();
      expect((await c.closed).code).toBe(1000);
    }
  });

  it('records seq gaps and contract violations, keeps unknown types', async () => {
    const c = await WsConnection.open(hub.url, wsHeaders(android()));
    await c.hello();
    hub.broadcast('future:thing', { anything: 1 });
    await c.waitFor((x) => x.type === 'future:thing', 'unknown type');
    expect(c.received.at(-1)?.known).toBe(false);
    expect(c.errors).toEqual([]);
    hub.broadcast('device:updated', { state: { deviceId: 'nope' } });
    hub.skipSeq = true;
    hub.updated(9, { power: true });
    await c.waitFor((x) => x.seq === 5, 'seq 5');
    expect(c.errors.join('\n')).toMatch(/device:updated seq 3 violates the contract/);
    expect(c.errors.join('\n')).toMatch(/seq 5 after 3 \(expected 4\)/);
  });

  it('waitFor times out with what was received', async () => {
    const c = await WsConnection.open(hub.url, wsHeaders(android()));
    await c.hello();
    await expect(
      c.waitFor((x) => x.type === 'command:result', 'command:result', 50),
    ).rejects.toThrow(/no command:result within 50 ms \(received: 1:server:hello/);
  });

  it('rejects open() when the upgrade is refused', async () => {
    await expect(WsConnection.open(hub.url, {})).rejects.toThrow(/failed to open/);
  });
});

describe('[FR-RT-04][FR-RT-05] RealtimeMirror (ADR-0004 reconnect + resync)', () => {
  it('syncs, applies newer events only, and resyncs with a cache drop after a restart', async () => {
    const m = new RealtimeMirror(android(), {
      name: 'test',
      backoffMs: [20, 200],
      headers: () => wsHeaders(android()),
    });
    await m.start();
    const v0 = snapshot.items[0]!.state.version;
    expect(m.devices.get(DEV)?.stateVersion).toBe(v0);
    expect(m.devices.get(DEV)?.status).toBe('online');

    hub.updated(v0 + 1, { power: false, brightness: 10 });
    await m.until(() => m.devices.get(DEV)?.stateVersion === v0 + 1, 'v+1', 1000);
    hub.updated(v0, { power: true }); // stale: ignored
    await m.current!.ping();
    expect(m.devices.get(DEV)?.state?.reported).toEqual({ power: false, brightness: 10 });

    const firstBoot = m.bootId;
    hub.restart();
    await m.until(() => m.syncs >= 2, 'second sync', 3000);
    expect(m.bootId).not.toBe(firstBoot);
    const kinds = m.events.map((e) => e.kind);
    expect(kinds).toContain('closed');
    expect(kinds).toContain('cache-cleared');
    // the cache was rebuilt from the snapshot of the "new" hub
    expect(m.devices.get(DEV)?.stateVersion).toBe(v0);
    expect(m.connections).toHaveLength(2);
    expect(m.connections[1]!.received[0]).toMatchObject({ type: 'server:hello', seq: 1 });
    expect(m.errors).toEqual([]);
    await m.stop();
  });
});
