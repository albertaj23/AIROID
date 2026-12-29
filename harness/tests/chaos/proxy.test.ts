/**
 * TST-001: the chaos fault proxy against a loopback echo/peer server. No sleeps: every wait is on
 * a socket event or a proxy event, with a timeout.
 */
import '../../src/net-guard.setup.js';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FaultProxy } from '../../src/chaos/proxy.js';

/** A hub stand-in: remembers every server-side socket and what it received. */
class Peer {
  private constructor(
    readonly server: net.Server,
    readonly sockets: net.Socket[],
    readonly received: string[],
  ) {}
  static async start(): Promise<Peer> {
    const sockets: net.Socket[] = [];
    const received: string[] = [];
    const server = net.createServer((s) => {
      sockets.push(s);
      s.on('data', (d) => received.push(String(d)));
      s.on('error', () => undefined);
    });
    const peer = new Peer(server, sockets, received);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    return peer;
  }
  get port() {
    return (this.server.address() as net.AddressInfo).port;
  }
  async close() {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

/** A client socket that records data and how it ended. */
class Client {
  data = '';
  ended: Promise<{ error?: string }>;
  private waiters: Array<() => void> = [];
  constructor(readonly socket: net.Socket) {
    socket.on('data', (d) => {
      this.data += String(d);
      for (const w of [...this.waiters]) w();
    });
    this.ended = new Promise((resolve) => {
      let error: string | undefined;
      socket.on('error', (e: NodeJS.ErrnoException) => (error = e.code ?? e.message));
      socket.on('close', () => resolve(error ? { error } : {}));
    });
  }
  static connect(port: number): Promise<Client> {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => resolve(new Client(s)));
      s.once('error', reject);
    });
  }
  until(text: string, timeoutMs = 2000): Promise<void> {
    if (this.data.includes(text)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no "${text}" within ${timeoutMs} ms (got "${this.data}")`)),
        timeoutMs,
      );
      const w = () => {
        if (!this.data.includes(text)) return;
        clearTimeout(timer);
        this.waiters = this.waiters.filter((x) => x !== w);
        resolve();
      };
      this.waiters.push(w);
    });
  }
}

function until(cond: () => boolean, what: string, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const tick = () => {
      if (cond()) return resolve();
      if (performance.now() - t0 > timeoutMs) return reject(new Error(`timed out: ${what}`));
      setImmediate(tick);
    };
    tick();
  });
}

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function setup() {
  const peer = await Peer.start();
  const proxy = await FaultProxy.start({ host: '127.0.0.1', port: peer.port });
  cleanup.push(
    () => peer.close(),
    () => proxy.close(),
  );
  const connect = async () => {
    const from = proxy.mark();
    const before = peer.sockets.length;
    const c = await Client.connect(proxy.port);
    cleanup.push(() => void c.socket.destroy());
    await proxy.waitFor((e) => e.kind === 'connected', 'upstream connected', 2000, from);
    await until(() => peer.sockets.length > before, 'peer accepted');
    const conn = proxy.connections.at(-1)!;
    const server = peer.sockets.at(-1)!;
    return { c, conn, server };
  };
  return { peer, proxy, connect };
}

describe('fault proxy (TST-001)', () => {
  it('[NFR-REL-02] pass forwards both directions and counts bytes', async () => {
    const { proxy, peer, connect } = await setup();
    const { c, conn, server } = await connect();
    c.socket.write('hello hub');
    await until(() => peer.received.join('') === 'hello hub', 'upstream got data');
    server.write('hello client');
    await c.until('hello client');
    expect(conn.forwarded).toEqual({ up: 9, down: 12 });
    expect(proxy.url).toBe(`http://127.0.0.1:${proxy.port}`);
  });

  it('[NFR-REL-02] classifies HTTP and WebSocket upgrade connections from their first bytes', async () => {
    const { proxy, connect } = await setup();
    const a = await connect();
    a.c.socket.write('GET /api/v1/health HTTP/1.1\r\nhost: x\r\n\r\n');
    const b = await connect();
    b.c.socket.write(
      'GET /api/v1/ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
    );
    const ws = await proxy.nextConnection('websocket');
    expect(ws.id).toBe(b.conn.id);
    expect(ws.requestLine).toBe('GET /api/v1/ws HTTP/1.1');
    await proxy.nextConnection('http');
    expect(a.conn.kind).toBe('http');
    expect(proxy.websockets().map((c) => c.id)).toEqual([b.conn.id]);
  });

  it('[NFR-REL-02] stall is half-open: nothing is forwarded, nothing is closed, closes are not passed on', async () => {
    const { proxy, peer, connect } = await setup();
    const { c, conn, server } = await connect();
    conn.stall();
    c.socket.write('lost up');
    server.write('lost down');
    // A round trip on a second, healthy connection proves the stalled bytes had time to arrive.
    const healthy = await connect();
    healthy.c.socket.write('ping');
    await until(() => peer.received.includes('ping'), 'healthy upstream');
    healthy.server.write('pong');
    await healthy.c.until('pong');
    await until(() => conn.discarded.up === 7 && conn.discarded.down === 9, 'discarded');
    expect(peer.received).not.toContain('lost up');
    expect(c.data).toBe('');

    // The hub side gives up (heartbeat): the proxy records it, the client never learns.
    const from = proxy.mark();
    server.destroy();
    await proxy.waitFor(
      (e) => e.kind === 'upstream-closed' && e.conn === conn.id,
      'up closed',
      2000,
      from,
    );
    expect(c.socket.destroyed).toBe(false);
    expect(conn.clientOpen).toBe(true);

    // When the network comes back, the client finally sees the close.
    conn.pass();
    expect(await c.ended).toEqual({});
  });

  it('[NFR-REL-02] pass after stall resumes forwarding on a connection both sides kept', async () => {
    const { peer, connect } = await setup();
    const { c, conn, server } = await connect();
    conn.stall();
    c.socket.write('dropped');
    await until(() => conn.discarded.up === 7, 'discarded');
    conn.pass();
    c.socket.write('after');
    await until(() => peer.received.join('') === 'after', 'forwarded after pass');
    server.write('back');
    await c.until('back');
  });

  it('[NFR-REL-02] drop closes both sides with FIN', async () => {
    const { connect } = await setup();
    const { c, conn, server } = await connect();
    const serverEnded = new Promise<boolean>((r) => server.on('close', (hadError) => r(hadError)));
    conn.drop();
    expect(await c.ended).toEqual({});
    expect(await serverEnded).toBe(false);
  });

  it('[NFR-REL-02] reset aborts both sides with RST', async () => {
    const { connect } = await setup();
    const { c, conn, server } = await connect();
    const serverErr = new Promise<string | undefined>((r) => {
      let code: string | undefined;
      server.on('error', (e: NodeJS.ErrnoException) => (code = e.code));
      server.on('close', () => r(code));
    });
    conn.reset();
    expect(await c.ended).toEqual({ error: 'ECONNRESET' });
    expect(await serverErr).toBe('ECONNRESET');
  });

  it('[NFR-REL-02] cut discards one direction only', async () => {
    const { proxy, peer, connect } = await setup();
    const { c, conn, server } = await connect();
    conn.cut('down');
    c.socket.write('request');
    await until(() => peer.received.join('') === 'request', 'request reached the hub');
    server.write('response lost');
    await until(() => conn.discarded.down === 13, 'response discarded');
    expect(c.data).toBe('');
    // The hub's close is lost with its response: the client just waits (a timeout, not a FIN).
    const from = proxy.mark();
    server.end();
    await proxy.waitFor(
      (e) => e.kind === 'upstream-closed' && e.conn === conn.id,
      'up closed',
      2000,
      from,
    );
    expect(c.socket.destroyed).toBe(false);
    conn.pass();
    expect(await c.ended).toEqual({});

    const up = await connect();
    up.conn.cut('up');
    up.c.socket.write('never');
    await until(() => up.conn.discarded.up === 5, 'request discarded');
    up.server.write('still arrives');
    await up.c.until('still arrives');
    expect(peer.received.join('')).toBe('request');
  });

  it('[NFR-REL-02] latency delays every chunk and keeps the order', async () => {
    const { proxy, connect } = await setup();
    proxy.latency(120);
    const { c, server } = await connect();
    const t0 = performance.now();
    server.write('a');
    server.write('b');
    server.write('c');
    await c.until('abc');
    expect(performance.now() - t0).toBeGreaterThanOrEqual(115);
    expect(c.data).toBe('abc');
  });

  it('[NFR-REL-02] proxy-wide faults apply to live and new connections; down/up flaps the network', async () => {
    const { proxy, connect } = await setup();
    const first = await connect();
    proxy.stall();
    expect(first.conn.isStalled).toBe(true);
    const second = await connect();
    expect(second.conn.isStalled).toBe(true);
    proxy.pass();
    expect(first.conn.isStalled || second.conn.isStalled).toBe(false);

    // Wi-Fi off: everything live is reset and new connections are refused.
    const from = proxy.mark();
    proxy.down();
    expect((await first.c.ended).error).toBe('ECONNRESET');
    // The reset can land before or after the TCP connect completes; both mean "refused".
    const refusedError = await Client.connect(proxy.port).then(
      async (c) => (await c.ended).error,
      (e: NodeJS.ErrnoException) => e.code,
    );
    expect(refusedError).toBe('ECONNRESET');
    await proxy.waitFor((e) => e.kind === 'refused', 'refused', 2000, from);

    // Wi-Fi on: connections work again.
    proxy.up();
    const third = await connect();
    third.server.write('ok');
    await third.c.until('ok');
  });

  it('[NFR-REL-02] an unreachable hub resets the client (connection refused)', async () => {
    const peer = await Peer.start();
    const port = peer.port;
    await peer.close();
    const proxy = await FaultProxy.start({ host: '127.0.0.1', port });
    cleanup.push(() => proxy.close());
    // As with a refusal: the reset may land before or after the TCP connect completes.
    const err = await Client.connect(proxy.port).then(
      async (c) => (await c.ended).error,
      (e: NodeJS.ErrnoException) => e.code,
    );
    expect(err).toBe('ECONNRESET');
    const e = await proxy.waitFor((x) => x.kind === 'upstream-failed', 'upstream failure');
    expect(e.detail).toBe('ECONNREFUSED');
  });

  it('[NFR-REL-02] waitFor times out with the events it saw', async () => {
    const { proxy } = await setup();
    await expect(proxy.waitFor((e) => e.kind === 'reset', 'a reset', 30)).rejects.toThrow(
      /no a reset within 30 ms/,
    );
  });

  it('[NFR-REL-02] close resets every live connection and stops listening', async () => {
    const { proxy, connect } = await setup();
    const { c } = await connect();
    await proxy.close();
    expect((await c.ended).error).toBe('ECONNRESET');
    await expect(Client.connect(proxy.port)).rejects.toThrow(/ECONNREFUSED/);
  });
});
