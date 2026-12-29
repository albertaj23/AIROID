/**
 * TST-003 WebSocket client-frame fuzzing (NFR-SEC-03, API_GUIDE "Close codes"), fixed seed.
 * For every generated frame the protocol decides the outcome (wsVerdict):
 *  - valid ClientMessage → processed, the socket stays open (a ping round trip still works);
 *  - well-formed message of an unknown type → ignored, the socket stays open;
 *  - invalid JSON, not an object, invalid data for a known type, binary → close 4002;
 *  - over wsMaxPayloadBytes → close 1009.
 * Every server frame must match the contract, and the hub must stay healthy with no leaked sockets.
 */
import * as fc from 'fast-check';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, WS_CLOSE } from '@nexus/contracts';
import { fuzzParams, wsFrames, wsVerdict } from '../../../../harness/src/security/fuzz.js';
import { connect, until, type TestClient } from '../ws/helpers.js';
import { startSecurityHub, type SecurityHub } from './setup.js';

const RUNS = 200;
const CLOSE_WAIT_MS = 3000;

let hub: SecurityHub;
let token: string;

beforeAll(async () => {
  hub = await startSecurityHub();
  await hub.listen();
  token = await hub.login('android');
});
afterAll(() => hub.close());

const withTimeout = <T>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timeout: ${what}`)), ms)),
  ]);

describe('WebSocket frame fuzzing (NFR-SEC-03)', () => {
  it('[NFR-SEC-03][NFR-REL-02] fuzzed client frames get exactly the documented outcome', async () => {
    let client: TestClient | undefined;
    const clients: TestClient[] = [];
    const counts: Record<string, number> = {};
    let nonce = 0;
    await fc.assert(
      fc.asyncProperty(wsFrames, async (f) => {
        if (!client || client.ws.readyState !== WebSocket.OPEN) {
          client = await connect(hub.wsUrl!, { bearer: token });
          clients.push(client);
          await client.hello();
        }
        const c = client;
        const verdict = wsVerdict(f, hub.config.wsMaxPayloadBytes);
        counts[verdict] = (counts[verdict] ?? 0) + 1;
        c.ws.send(f.data, { binary: f.binary });
        if (verdict === 'ok' || verdict === 'ignored') {
          // A ping after the frame proves the frame was processed and the socket is still open.
          const n = `n${++nonce}`;
          await withTimeout(c.roundTrip(n), CLOSE_WAIT_MS, `pong after ${f.how}`);
        } else {
          const { code } = await withTimeout(c.closed, CLOSE_WAIT_MS, `close after ${f.how}`);
          const want = verdict === 'too-large' ? 1009 : WS_CLOSE.protocolError;
          if (code !== want) throw new Error(`${f.how}: closed ${code}, expected ${want}`);
        }
        if (c.violations.length) throw new Error(`${f.how}: ${c.violations.join('; ')}`);
      }),
      fuzzParams(RUNS),
    );
    for (const c of clients) await c.closeAndWait();
    if (process.env.NEXUS_FUZZ_STATS === '1') console.warn('ws verdicts', JSON.stringify(counts));
    // All four outcomes were exercised.
    expect(Object.keys(counts).sort()).toEqual(['ignored', 'ok', 'protocol-error', 'too-large']);
    // No socket leaked, and the hub still serves REST and new sockets.
    await until(
      () => hub.nexus.modules.websocket!.name === 'websocket' && wsStats().sockets === 0,
      'sockets closed',
    );
    const health = await fetch(`${hub.base}${API_PREFIX}/health`);
    expect(health.status).toBe(200);
    const fresh = await connect(hub.wsUrl!, { bearer: token });
    await fresh.hello();
    await fresh.roundTrip('after-fuzz');
    await fresh.closeAndWait();
  }, 120_000);

  it('[NFR-SEC-03] a text frame with invalid UTF-8 closes the socket (1007), the hub stays up', async () => {
    const c = await connect(hub.wsUrl!, { bearer: token });
    await c.hello();
    c.ws.send(Buffer.from([0x7b, 0xff, 0xfe, 0x7d]), { binary: false });
    const { code } = await withTimeout(c.closed, CLOSE_WAIT_MS, 'close after invalid UTF-8');
    expect(code).toBe(1007);
    const again = await connect(hub.wsUrl!, { bearer: token });
    await again.hello();
    await again.closeAndWait();
  });
});

function wsStats() {
  return (hub.nexus.modules.websocket as unknown as { stats(): { sockets: number } }).stats();
}
