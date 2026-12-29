/**
 * BE-010 on a real Fastify server bound to an ephemeral loopback port (config.port = 0):
 *  - composition root: the onListen wiring feeds the actually bound port into /server/info,
 *    server.status is published on listen and shutting_down on close;
 *  - LAN mode with injected interfaces and a fake advertiser (never multicasts in tests).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { API_PREFIX, LoginResponse, ServerInfo } from '@nexus/contracts';
import type { DomainEvent } from '../../../src/core/bus.js';
import { createNetworkModule } from '../../../src/modules/network/index.js';
import { createNexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';
import { apiNotFound, createHttpServer } from '../../../src/server/http.js';
import { makeDeps } from '../../helpers/test-app.js';
import { fakeAdvertiser, MACOS_TABLE } from '../../unit/network/fixtures.js';

const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});

const boundPort = (addr: string | AddressInfo | null) => (addr as AddressInfo).port;

describe('network manager on a listening server', () => {
  it('[NFR-SEC-07][FR-UI-07] composition root: /server/info reports the bound loopback port; status on listen and close', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-net-'));
    closers.push(async () => fs.rmSync(dataDir, { recursive: true, force: true }));
    const config = {
      ...loadConfig({ NEXUS_DATA_DIR: dataDir, NEXUS_PORT: '0' }),
      webDistDir: path.join(dataDir, 'no-web'),
    };
    const hub = await createNexusApp(config, {
      env: { NEXUS_BOOTSTRAP_USER: 'admin', NEXUS_BOOTSTRAP_PASSWORD: 'correct-horse-battery' },
    });
    const events: DomainEvent[] = [];
    hub.deps.bus.subscribe((e) => events.push(e));
    let closed = false;
    closers.push(async () => {
      if (!closed) await hub.app.close();
    });

    await hub.app.listen({ host: config.host, port: config.port });
    const port = boundPort(hub.app.server.address());
    expect(port).toBeGreaterThan(0);
    const base = `http://127.0.0.1:${port}${API_PREFIX}`;

    const unauth = await fetch(`${base}/server/info`);
    expect(unauth.status).toBe(401);

    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'correct-horse-battery',
        clientType: 'android',
      }),
    });
    const { token } = LoginResponse.parse(await login.json());
    const res = await fetch(`${base}/server/info`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const info = ServerInfo.parse(await res.json());
    expect(info).toMatchObject({
      bootId: hub.bootId,
      lan: false,
      mdns: false,
      urls: [`http://127.0.0.1:${port}`],
    });

    const statuses = () => events.filter((e) => e.type === 'server.status');
    expect(statuses()).toEqual([
      expect.objectContaining({ status: 'ok', urls: [`http://127.0.0.1:${port}`] }),
    ]);
    await hub.app.close();
    closed = true;
    expect(statuses().at(-1)).toMatchObject({ status: 'shutting_down' });
  });

  it('[SRS-8.1][FR-DISC-03] LAN mode: advertised port and URLs use the bound port; unpublished on close', async () => {
    const deps = makeDeps({ config: loadConfig({ NEXUS_LAN: '1', NEXUS_PORT: '0' }) });
    const advertiser = fakeAdvertiser();
    const app = await createHttpServer();
    const net = createNetworkModule(deps, {
      bootId: 'boot_01JF8Z3W5Q9V2K7M4N6P8R0001',
      version: '0.1.0',
      boundAddress: () => app.server.address(),
      interfaces: () => MACOS_TABLE,
      advertiser,
    });
    await net.routes!(app);
    app.setNotFoundHandler(apiNotFound);
    app.addHook('onListen', async () => net.listening());
    app.addHook('onClose', async () => net.stop?.());
    closers.push(() => app.close());

    // bind loopback only: the test must not open a LAN socket
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = boundPort(app.server.address());
    expect(advertiser.published.map((a) => a.port)).toEqual([port]);

    const res = await fetch(`http://127.0.0.1:${port}${API_PREFIX}/server/info`);
    const info = ServerInfo.parse(await res.json());
    expect(info).toMatchObject({
      lan: true,
      mdns: true,
      urls: [`http://10.0.0.7:${port}`, `http://192.168.1.20:${port}`],
    });

    await app.close();
    expect(advertiser.unpublished).toBe(1);
    expect(deps.clock.pendingTimers()).toBe(0);
  });
});
