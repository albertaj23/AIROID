/**
 * TST-003 size limits (NFR-SEC-03, EXECUTION_PLAN bodyLimit 256 KiB, BE-008 64 KiB WS frames):
 *  - an HTTP body over 256 KiB is refused with the error envelope on every body route, whether it
 *    is announced by Content-Length or streamed chunked, and changes nothing;
 *  - a huge announced Content-Length is refused without waiting for the bytes;
 *  - an unauthenticated big body is refused with 401 before it is read;
 *  - a WS message over 64 KiB (single frame, fragmented, text or binary) closes with 1009.
 */
import net from 'node:net';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, ROUTES } from '@nexus/contracts';
import { envelopeProblems, validBodies } from '../../../../harness/src/security/fuzz.js';
import {
  bodyRoutes,
  concretePath,
  describeRoute,
} from '../../../../harness/src/security/routes.js';
import { connect } from '../ws/helpers.js';
import {
  createFixtures,
  fingerprint,
  freshIp,
  startSecurityHub,
  type Fixtures,
  type SecurityHub,
} from './setup.js';

const BODY_LIMIT = 256 * 1024;

let hub: SecurityHub;
let token: string;
let fx: Fixtures;

beforeAll(async () => {
  hub = await startSecurityHub();
  await hub.listen();
  token = await hub.login('android');
  fx = await createFixtures(hub, token);
});
afterAll(() => hub.close());

/** A JSON object of exactly `bytes` bytes: {"pad":"xxx…"} (valid JSON, just big). */
const bodyOfSize = (bytes: number) => `{"pad":"${'x'.repeat(bytes - 10)}"}`;

/** Raw HTTP/1.1 exchange on a socket; resolves the status line's code and the body text. */
function rawRequest(
  head: string,
  body: string | Buffer = '',
  opts: { endAfterHead?: boolean; timeoutMs?: number } = {},
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const [host, port] = hub.host!.split(':');
    const sock = net.connect(Number(port), host!);
    let data = '';
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`no response within ${opts.timeoutMs ?? 5000} ms`));
    }, opts.timeoutMs ?? 5000);
    sock.on('data', (d) => {
      data += d.toString('latin1');
      const m = /^HTTP\/1\.1 (\d{3})/.exec(data);
      const end = data.indexOf('\r\n\r\n');
      const len = /content-length: (\d+)/i.exec(data);
      if (m && end >= 0 && len && data.length >= end + 4 + Number(len[1])) {
        clearTimeout(timer);
        sock.destroy();
        resolve({ status: Number(m[1]), text: data.slice(end + 4) });
      }
    });
    sock.on('error', (e) => {
      clearTimeout(timer);
      // The server may reset after answering an oversized upload; use what arrived.
      const m = /^HTTP\/1\.1 (\d{3})/.exec(data);
      if (m) resolve({ status: Number(m[1]), text: data.slice(data.indexOf('\r\n\r\n') + 4) });
      else reject(e);
    });
    sock.write(head);
    if (!opts.endAfterHead) sock.write(body);
  });
}

describe('HTTP body limit (NFR-SEC-03)', () => {
  it('[NFR-SEC-03] a body of 256 KiB + 1 byte → 400 VALIDATION_FAILED envelope on every body route, nothing changes', async () => {
    const before = await fingerprint(hub, token);
    for (const r of bodyRoutes()) {
      const res = await hub.inject({
        method: r.method,
        url: concretePath(r, fx.byKind),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        payload: bodyOfSize(BODY_LIMIT + 1),
        remoteAddress: freshIp(),
      });
      // API_GUIDE "Errors": a body over 256 KiB is VALIDATION_FAILED (400). See TST-003-F4.
      expect(res.statusCode, `${describeRoute(r)}: ${res.body.slice(0, 200)}`).toBe(400);
      expect(envelopeProblems(400, res.json(), 'VALIDATION_FAILED')).toEqual([]);
      expect(res.json().error.message).toMatch(/too large/i);
    }
    expect(await fingerprint(hub, token)).toBe(before);
  });

  it('[NFR-SEC-03] a body of exactly 256 KiB is read (refused by the schema, not by size)', async () => {
    const r = ROUTES.find((x) => x.operationId === 'createGroup')!;
    const res = await hub.inject({
      method: 'POST',
      url: concretePath(r),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: bodyOfSize(BODY_LIMIT),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).not.toMatch(/too large/i);
  });

  it('[NFR-SEC-03] a chunked upload over the limit (no Content-Length) → 400 envelope', async () => {
    const chunk = 'x'.repeat(64 * 1024);
    let body = '';
    const parts = ['{"pad":"', chunk, chunk, chunk, chunk, chunk, '"}'];
    for (const p of parts) body += `${Buffer.byteLength(p).toString(16)}\r\n${p}\r\n`;
    body += '0\r\n\r\n';
    const res = await rawRequest(
      `POST ${API_PREFIX}/groups HTTP/1.1\r\nHost: ${hub.host}\r\nAuthorization: Bearer ${token}\r\n` +
        'Content-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n',
      body,
    );
    expect(res.status).toBe(400);
    expect(envelopeProblems(400, JSON.parse(res.text), 'VALIDATION_FAILED')).toEqual([]);
  });

  it('[NFR-SEC-03] a 10 GB Content-Length is refused at once, without waiting for the bytes', async () => {
    const res = await rawRequest(
      `POST ${API_PREFIX}/groups HTTP/1.1\r\nHost: ${hub.host}\r\nAuthorization: Bearer ${token}\r\n` +
        'Content-Type: application/json\r\nContent-Length: 10737418240\r\nConnection: close\r\n\r\n',
      '',
      { endAfterHead: true, timeoutMs: 3000 },
    );
    expect(res.status).toBe(400);
    expect(envelopeProblems(400, JSON.parse(res.text), 'VALIDATION_FAILED')).toEqual([]);
  });

  it('[NFR-SEC-01][NFR-SEC-03] an unauthenticated big upload gets 401 before the body is read', async () => {
    const res = await rawRequest(
      `POST ${API_PREFIX}/devices HTTP/1.1\r\nHost: ${hub.host}\r\n` +
        'Content-Type: application/json\r\nContent-Length: 104857600\r\nConnection: close\r\n\r\n',
      '',
      { endAfterHead: true, timeoutMs: 3000 },
    );
    expect(res.status).toBe(401);
    expect(envelopeProblems(401, JSON.parse(res.text), 'UNAUTHENTICATED')).toEqual([]);
  });

  // FINDING TST-003-F4 (info): the TST-003 brief expects 413 for an oversized body; the hub maps
  // Fastify's 413 to 400 VALIDATION_FAILED, as API_GUIDE documents. 413 Content Too Large
  // (RFC 9110 §15.5.14) tells generic clients and proxies not to retry the same body. Either
  // return 413 with the envelope (http.ts error handler + API_GUIDE + ERROR_HTTP_STATUS has no
  // 413 code) or keep 400 and delete this test.
  // TST-003-F4 decided: an oversized body stays 400 VALIDATION_FAILED, as API_GUIDE documents
  // (the contract has no 413); the test below asserts that.

  it('[NFR-SEC-03] login bodies over the limit are refused too (public route)', async () => {
    const r = ROUTES.find((x) => x.operationId === 'login')!;
    const big = JSON.stringify({
      ...(validBodies(r)[0] as object),
      password: 'p'.repeat(BODY_LIMIT),
    });
    const res = await hub.inject({
      method: 'POST',
      url: concretePath(r),
      headers: { 'content-type': 'application/json' },
      payload: big,
      remoteAddress: freshIp(),
    });
    expect(res.statusCode).toBe(400);
    expect(envelopeProblems(400, res.json(), 'VALIDATION_FAILED')).toEqual([]);
  });
});

describe('WebSocket message limit (NFR-SEC-03)', () => {
  const max = () => hub.config.wsMaxPayloadBytes;

  it('[NFR-SEC-03] one text frame over 64 KiB → 1009', async () => {
    const c = await connect(hub.wsUrl!, { bearer: token });
    await c.hello();
    c.ws.send('x'.repeat(max() + 1));
    expect((await c.closed).code).toBe(1009);
  });

  it('[NFR-SEC-03] one binary frame over 64 KiB → 1009 (size is checked before the type)', async () => {
    const c = await connect(hub.wsUrl!, { bearer: token });
    await c.hello();
    c.ws.send(Buffer.alloc(max() + 1), { binary: true });
    expect((await c.closed).code).toBe(1009);
  });

  it('[NFR-SEC-03] a fragmented message whose fragments are small but whose total is over 64 KiB → 1009', async () => {
    const c = await connect(hub.wsUrl!, { bearer: token });
    await c.hello();
    const piece = 'x'.repeat(16 * 1024);
    for (let i = 0; i < 4; i++) c.ws.send(piece, { fin: false });
    c.ws.send('xx', { fin: true });
    expect((await c.closed).code).toBe(1009);
  });

  it('[NFR-SEC-03] a frame of exactly 64 KiB is accepted (and judged by the protocol: 4002)', async () => {
    const c = await connect(hub.wsUrl!, { bearer: token });
    await c.hello();
    c.ws.send('x'.repeat(max()));
    expect((await c.closed).code).toBe(4002);
    // The hub is still fine.
    const again = await connect(hub.wsUrl!, { bearer: token });
    await again.hello();
    await again.roundTrip('ok');
    await again.closeAndWait();
    expect(again.ws.readyState).toBe(WebSocket.CLOSED);
  });
});
