/**
 * HAR-002: the network guard (AC10, NFR-REL-01, ADR-0006). Blocked targets are TEST-NET-1
 * (192.0.2.0/24, RFC 5737) and `.invalid` names (RFC 2606), so even a guard bug sends nothing real.
 */
import '../src/net-guard.setup.js';
import { spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  installNetGuard,
  isLoopbackHost,
  NET_GUARD_MARKER,
  NetGuardError,
} from '../src/net-guard.js';

const guard = installNetGuard();
const here = path.dirname(fileURLToPath(import.meta.url));

/** Runs fn, expects a NetGuardError for `host`, and leaves the guard clean for afterEach. */
async function expectBlocked(host: string, fn: () => unknown) {
  let caught: unknown;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(NetGuardError);
  expect((caught as NetGuardError).message).toContain(host);
  expect(guard.violations.map((v) => v.host)).toContain(host);
  expect(() => guard.assertClean()).toThrow(/non-loopback network access/);
  expect(guard.violations).toHaveLength(0);
}

let server: http.Server;
let port = 0;
beforeAll(async () => {
  server = http.createServer((_q, r) => r.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as net.AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('[AC-10][NFR-REL-01] net guard', () => {
  it('classifies loopback hosts', () => {
    for (const h of [
      '127.0.0.1',
      '127.8.9.10',
      '::1',
      '[::1]',
      'localhost',
      'LOCALHOST',
      'hub.localhost',
      '::ffff:127.0.0.1',
    ])
      expect(isLoopbackHost(h), h).toBe(true);
    for (const h of [
      '192.168.1.20',
      '10.0.0.1',
      '0.0.0.0',
      '::',
      'example.com',
      'localhost.example.com',
      '128.0.0.1',
      '224.0.0.251',
    ])
      expect(isLoopbackHost(h), h).toBe(false);
  });

  it('allows loopback TCP, HTTP and fetch', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(await res.text()).toBe('ok');
    const viaLocalhost = await fetch(`http://localhost:${port}/`).catch(() => undefined);
    // localhost may resolve to ::1 first where nothing listens; it must just not be a guard error
    expect(guard.violations).toHaveLength(0);
    void viaLocalhost;
    await new Promise<void>((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1', () => {
        s.destroy();
        resolve();
      });
      s.on('error', reject);
    });
  });

  it('blocks net.connect / net.createConnection to a LAN or internet address', async () => {
    await expectBlocked('192.0.2.10', () => net.connect(80, '192.0.2.10'));
    await expectBlocked('192.0.2.11', () => net.createConnection({ host: '192.0.2.11', port: 80 }));
    await expectBlocked('example.invalid', () => new net.Socket().connect(443, 'example.invalid'));
  });

  it('blocks tls.connect and http.request', async () => {
    await expectBlocked('example.invalid', () =>
      tls.connect({ host: 'example.invalid', port: 443 }),
    );
    await expectBlocked('192.0.2.12', () => http.get('http://192.0.2.12/'));
  });

  it('blocks fetch with a clear error before any socket is opened', async () => {
    await expectBlocked('cdn.example.invalid', () =>
      fetch('https://cdn.example.invalid/font.woff2'),
    );
    await expectBlocked('192.0.2.13', () => fetch(new URL('http://192.0.2.13:8080/x')));
  });

  it('records a violation even when the caller swallows the error (global WebSocket)', async () => {
    const ws = new WebSocket('ws://192.0.2.14:8080/api/v1/ws');
    await new Promise<void>((resolve) => {
      ws.onerror = () => resolve();
      ws.onclose = () => resolve();
    });
    expect(guard.violations.map((v) => v.host)).toContain('192.0.2.14');
    expect(() => guard.assertClean()).toThrow(/192\.0\.2\.14/);
  });

  it('blocks UDP to non-loopback (mDNS multicast) unless allowed', async () => {
    const sock = dgram.createSocket('udp4');
    try {
      await expectBlocked('224.0.0.251', () => sock.send('x', 5353, '224.0.0.251'));
      await expectBlocked('192.0.2.15', () =>
        sock.send(Buffer.from('x'), 0, 1, 5353, '192.0.2.15'),
      );
      await new Promise<void>((resolve, reject) =>
        sock.send('x', 9, '127.0.0.1', (err) => (err ? reject(err) : resolve())),
      );
    } finally {
      sock.close();
    }
  });

  it('honours allowHosts', async () => {
    const extra = installNetGuard({ allowHosts: ['192.0.2.99'] });
    expect(extra.violations).toBe(guard.violations); // same process-wide guard
    const s = net.connect({ host: '192.0.2.99', port: 9 });
    s.on('error', () => undefined);
    s.destroy();
    expect(guard.violations).toHaveLength(0);
  });

  it('installs in a plain node process via --import with NEXUS_NET_GUARD=1 and prints the marker', () => {
    const r = spawnSync(
      process.execPath,
      [
        '--import',
        path.join(here, '..', 'src', 'net-guard.ts'),
        '-e',
        "try { require('node:net').connect(80, '192.0.2.16') } catch (e) { console.log(e.name) }",
      ],
      { env: { ...process.env, NEXUS_NET_GUARD: '1' }, encoding: 'utf8', timeout: 10_000 },
    );
    expect(r.status).toBe(0);
    expect(r.stderr).toContain(`${NET_GUARD_MARKER} socket.connect 192.0.2.16:80`);
    expect(r.stdout).toContain('NetGuardError');
  });
});
