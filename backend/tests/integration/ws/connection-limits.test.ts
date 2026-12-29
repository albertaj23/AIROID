/**
 * SEC-W8 F-2 (docs/security/WAVE8_THREAT_MODEL.md): live connections are bounded per account and
 * over the hub, and one the hub drops is torn down if it does not close.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, LoginResponse, WS_CLOSE } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { connect, startHub, tryConnect, until, type Hub, type TestClient } from './helpers.js';

let hub: Hub;
const clock = new FakeClock(new Date().toISOString());
const open: TestClient[] = [];

beforeAll(async () => {
  hub = await startHub({ clock });
});
afterAll(async () => {
  for (const c of open.splice(0)) c.ws.terminate();
  await hub.close();
});

async function account(name: string): Promise<string> {
  const res = await fetch(`${hub.base}${API_PREFIX}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: name,
      password: `pw-${randomBytes(9).toString('base64url')}`,
      clientType: 'android',
    }),
  });
  return LoginResponse.parse(await res.json()).token!;
}

async function dial(bearer: string) {
  const res = await tryConnect(hub.wsUrl, { bearer });
  if (res.client) open.push(res.client);
  return res;
}

async function closeAll() {
  for (const c of open.splice(0)) await c.closeAndWait();
  await until(() => hub.ws.stats().sockets === 0, 'all sockets closed');
}

describe('live connection limits', () => {
  it('[NFR-REL-02] 3 for an account in no network, 10 for a hub admin', async () => {
    for (const [token, max] of [
      [await account('lonely'), 3],
      [await hub.login('android'), 10],
    ] as const) {
      for (let i = 0; i < max; i++) expect((await dial(token)).opened, `${i}`).toBe(true);
      expect((await dial(token)).status).toBe(429);
      await closeAll();
    }
  });

  it('[NFR-REL-02] upgrades that arrive together cannot overshoot', async () => {
    const token = await account('rush');
    await Promise.all(Array.from({ length: 30 }, () => dial(token)));
    await until(() => hub.ws.stats().sockets === 3, 'the extra sockets are gone');
    expect(hub.ws.stats().connections).toBe(3);
    await closeAll();
  });

  it('[NFR-REL-02] a dropped connection that does not close is terminated after 2 s', async () => {
    const c = await connect(hub.wsUrl, { bearer: await hub.login('android') });
    open.push(c);
    await c.hello();
    c.ws.pause(); // never reads the close frame, so the handshake cannot finish
    c.send('{not json');
    await until(() => hub.ws.stats().connections === 0, 'dropped');
    expect(hub.ws.stats().sockets).toBe(1);
    clock.advance(1_999);
    expect(hub.ws.stats().sockets).toBe(1);
    clock.advance(1);
    await until(() => hub.ws.stats().sockets === 0, 'terminated');
    c.ws.resume();
    expect((await c.closed).code).not.toBe(WS_CLOSE.shuttingDown);
  });
});
