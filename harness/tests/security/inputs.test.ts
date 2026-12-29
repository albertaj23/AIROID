/**
 * TST-003 black-box input handling against the production hub (NFR-SEC-03), over real sockets so
 * the HTTP parser, body streaming and the WebSocket framing are the production ones:
 *  - body fuzzing on every body route (fewer runs than in-process; login is rate limited per IP
 *    and is fuzzed in-process), raw non-UTF-8 bytes;
 *  - body over 256 KiB (Content-Length and chunked) → 400 envelope; WS message over 64 KiB → 1009;
 *  - WS frame fuzzing with the protocol oracle.
 * Every property uses FUZZ_SEED. The hub must not log a single 5xx or crash.
 */
import '../../src/net-guard.setup.js';
import * as fc from 'fast-check';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_PREFIX,
  CandidateListResponse,
  CreateDeviceRequest,
  Device,
  Group,
  RATE_LIMITED_OPERATIONS,
  ROUTES,
  UserGroup,
  WS_PATH,
} from '@nexus/contracts';
import {
  bodyAnswerProblems,
  bodyCases,
  bodyIsValid,
  envelopeProblems,
  fuzzParams,
  invalidFixtureBodies,
  validBodies,
  wsFrames,
  wsVerdict,
} from '../../src/security/fuzz.js';
import { startSecurityHub, type SecurityHub } from '../../src/security/hub.js';
import { bodyRoutes, concretePath, describeRoute } from '../../src/security/routes.js';
import { stateFingerprint, waitForQuietCommands } from '../../src/security/state.js';

/** Rate-limited per IP (10/min): fuzzing them over real sockets would only measure the limiter;
 *  the in-process suite fuzzes them. */
const RATE_LIMITED = new Set(RATE_LIMITED_OPERATIONS);

const RUNS = 30;
const WS_MAX = 64 * 1024;

let hub: SecurityHub;
let token: string;
const ids: { byPrefix: Record<string, string>; byKind: Record<string, string> } = {
  byPrefix: {},
  byKind: {},
};

const api = async (
  method: string,
  path: string,
  body?: string | Uint8Array,
  contentType = 'application/json',
) => {
  const res = await fetch(`${hub.url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'content-type': contentType } : {}),
    },
    ...(body !== undefined ? { body } : {}),
  });
  return { status: res.status, text: await res.text() };
};
const post = async (path: string, body: unknown) => {
  const r = await api('POST', `${API_PREFIX}${path}`, JSON.stringify(body));
  if (r.status >= 300) throw new Error(`POST ${path} -> ${r.status} ${r.text}`);
  return JSON.parse(r.text) as unknown;
};
const fingerprint = () => stateFingerprint((p) => hub.get(token, p));

beforeAll(async () => {
  hub = await startSecurityHub();
  token = await hub.login('android');
  const group = Group.parse(await post('/groups', { name: 'Fixture group' }));
  const createDevice = ROUTES.find((r) => r.operationId === 'createDevice')!;
  const base = CreateDeviceRequest.parse(
    validBodies(createDevice, { grp: group.id }).find(
      (b) => (b as { capabilities: unknown[] }).capabilities.length > 2,
    ),
  );
  const device = Device.parse(
    await post('/devices', { ...base, adapterConfig: { tickMs: 0, latencyMs: 1 } }),
  );
  const cand = CandidateListResponse.parse(await post('/discovery/scan', {})).items[0]!;
  Object.assign(ids.byPrefix, { grp: group.id, dev: device.id, cand: cand.id });
  Object.assign(ids.byKind, { group: group.id, device: device.id, candidate: cand.id });
  const userGroup = UserGroup.parse(await post('/user-groups', { name: 'Fixture users' }));
  ids.byPrefix.ugr = userGroup.id;
  ids.byKind.userGroup = userGroup.id;
}, 240_000);

afterAll(async () => {
  // A 5xx or an uncaught error would show up in the production log.
  const logs = hub.hub.logs();
  expect(logs).not.toMatch(/"statusCode":5\d\d/);
  expect(logs).not.toMatch(/unhandled error|uncaught/i);
  expect(hub.hub.netViolations()).toEqual([]);
  await hub.dispose();
});

describe('HTTP bodies over real sockets (NFR-SEC-03)', () => {
  for (const r of bodyRoutes().filter((x) => !RATE_LIMITED.has(x.operationId))) {
    it(`[NFR-SEC-03] ${describeRoute(r)}: fuzzed bodies → contract answer, rejected ones change nothing`, async () => {
      await fc.assert(
        fc.asyncProperty(
          bodyCases(validBodies(r, ids.byPrefix), invalidFixtureBodies(r)),
          async (c) => {
            const valid = bodyIsValid(r, c.text);
            if (!valid) await waitForQuietCommands((p) => hub.get(token, p));
            const before = valid ? undefined : await fingerprint();
            const res = await api(r.method, concretePath(r, ids.byKind), c.text);
            const problems = bodyAnswerProblems(r, valid, res.status, res.text);
            if (!valid && (await fingerprint()) !== before) problems.push('state changed');
            if (problems.length)
              throw new Error(`${c.how}\n${c.text.slice(0, 200)}\n${problems.join('\n')}`);
          },
        ),
        fuzzParams(RUNS),
      );
    }, 120_000);
  }

  it('[NFR-SEC-03] raw bytes that are not UTF-8 never cause a 5xx', async () => {
    const r = ROUTES.find((x) => x.operationId === 'createGroup')!;
    const cases = [
      Buffer.from([0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]),
      Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]),
      Buffer.from([0xfe, 0xff, 0x00, 0x7b, 0x00, 0x7d]),
      Buffer.from([0xc0, 0xaf]),
      Buffer.alloc(1024, 0),
    ];
    for (const b of cases) {
      const res = await api('POST', concretePath(r), b);
      expect(res.status, b.toString('hex').slice(0, 40)).toBeLessThan(500);
      if (res.status >= 400) expect(envelopeProblems(res.status, JSON.parse(res.text))).toEqual([]);
    }
  });
});

/**
 * The hub refuses an oversized body from its header and closes, which can reset the connection
 * while the client is still writing, before it has read the answer. Only that reset is tried again;
 * the answer itself must still come.
 */
async function untilAnswered<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (err) {
      const { code } = ((err as Error).cause ?? {}) as { code?: string };
      if (attempt === 5 || (code !== 'ECONNRESET' && code !== 'EPIPE')) throw err;
    }
  }
}

describe('size limits (NFR-SEC-03)', () => {
  it('[NFR-SEC-03] a body over 256 KiB → 400 VALIDATION_FAILED envelope on every body route', async () => {
    const before = await fingerprint();
    const big = `{"pad":"${'x'.repeat(256 * 1024)}"}`;
    for (const r of bodyRoutes().filter((x) => !RATE_LIMITED.has(x.operationId))) {
      const res = await untilAnswered(() => api(r.method, concretePath(r, ids.byKind), big));
      expect(res.status, describeRoute(r)).toBe(400); // 400, not 413: see TST-003-F4
      expect(envelopeProblems(400, JSON.parse(res.text), 'VALIDATION_FAILED')).toEqual([]);
    }
    // Streamed without a Content-Length.
    const stream = () =>
      new ReadableStream<Uint8Array>({
        start(ctl) {
          ctl.enqueue(new TextEncoder().encode('{"pad":"'));
          for (let i = 0; i < 5; i++) ctl.enqueue(new TextEncoder().encode('x'.repeat(64 * 1024)));
          ctl.enqueue(new TextEncoder().encode('"}'));
          ctl.close();
        },
      });
    const res = await untilAnswered(() =>
      fetch(`${hub.url}${API_PREFIX}/groups`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: stream(),
        duplex: 'half',
      } as RequestInit),
    );
    expect(res.status).toBe(400);
    expect(envelopeProblems(400, await res.json(), 'VALIDATION_FAILED')).toEqual([]);
    expect(await fingerprint()).toBe(before);
  });

  it('[NFR-SEC-03] a WS message over 64 KiB → 1009 (single frame and fragmented)', async () => {
    for (const send of [
      (ws: WebSocket) => ws.send('x'.repeat(WS_MAX + 1)),
      (ws: WebSocket) => {
        for (let i = 0; i < 5; i++) ws.send('x'.repeat(16 * 1024), { fin: i === 4 });
      },
    ]) {
      const ws = await openWs();
      send(ws.socket);
      expect(await ws.closed).toBe(1009);
    }
  });
});

describe('WebSocket frames (NFR-SEC-03)', () => {
  it('[NFR-SEC-03][NFR-REL-02] fuzzed frames get the documented outcome; the hub stays up', async () => {
    let ws: Awaited<ReturnType<typeof openWs>> | undefined;
    let n = 0;
    await fc.assert(
      fc.asyncProperty(wsFrames, async (f) => {
        if (!ws || ws.socket.readyState !== WebSocket.OPEN) ws = await openWs();
        const verdict = wsVerdict(f, WS_MAX);
        ws.socket.send(f.data, { binary: f.binary });
        if (verdict === 'ok' || verdict === 'ignored') {
          const nonce = `h${++n}`;
          ws.socket.send(JSON.stringify({ type: 'client:ping', data: { nonce } }));
          await ws.waitPong(nonce);
        } else {
          const code = await Promise.race([
            ws.closed,
            new Promise<number>((_, reject) =>
              setTimeout(() => reject(new Error(`no close after ${f.how}`)), 3000),
            ),
          ]);
          const want = verdict === 'too-large' ? 1009 : 4002;
          if (code !== want) throw new Error(`${f.how}: closed ${code}, expected ${want}`);
        }
      }),
      fuzzParams(80),
    );
    ws?.socket.close();
    const again = await openWs();
    again.socket.send(JSON.stringify({ type: 'client:ping', data: { nonce: 'final' } }));
    await again.waitPong('final');
    again.socket.close();
  }, 120_000);
});

/** A Bearer WebSocket with the close code and pong nonces collected. */
async function openWs() {
  const socket = new WebSocket(`ws://${hub.host}${WS_PATH}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const pongs = new Set<string>();
  const waiters = new Map<string, () => void>();
  socket.on('message', (d) => {
    const m = JSON.parse(String(d)) as { type: string; data: { nonce?: string } };
    if (m.type === 'pong' && m.data.nonce) {
      pongs.add(m.data.nonce);
      waiters.get(m.data.nonce)?.();
    }
  });
  const closed = new Promise<number>((resolve) => socket.once('close', (code) => resolve(code)));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  const waitPong = (nonce: string) =>
    new Promise<void>((resolve, reject) => {
      if (pongs.has(nonce)) return resolve();
      const t = setTimeout(() => reject(new Error(`no pong ${nonce}`)), 3000);
      waiters.set(nonce, () => {
        clearTimeout(t);
        resolve();
      });
      void closed.then((code) =>
        reject(new Error(`closed ${code} while waiting for pong ${nonce}`)),
      );
    });
  return { socket, closed, waitPong };
}
