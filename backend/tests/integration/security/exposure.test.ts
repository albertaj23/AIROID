/**
 * TST-003 exposure (NFR-SEC-07, ADR-0006): with the default configuration the hub listens on
 * loopback only — checked on the real bound socket, using the same listen call as src/index.ts —
 * and only NEXUS_LAN=1 selects 0.0.0.0. Nothing here ever listens on a non-loopback address.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_PREFIX, ServerInfo } from '@nexus/contracts';
import { createNexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';

describe('network exposure (NFR-SEC-07)', () => {
  it('[NFR-SEC-07] default config: the bound socket is 127.0.0.1 only, and server/info says local-only', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sec-bind-'));
    // Only the data dir and a free port differ from a bare `node backend/dist/index.js`.
    const config = {
      ...loadConfig({ NEXUS_DATA_DIR: dataDir, NEXUS_PORT: '0' }),
      webDistDir: path.join(dataDir, 'none'),
    };
    expect(config.host).toBe('127.0.0.1');
    expect(config.lan).toBe(false);
    const password = randomBytes(15).toString('base64url');
    const nexus = await createNexusApp(config, {
      env: { NEXUS_BOOTSTRAP_USER: 'admin', NEXUS_BOOTSTRAP_PASSWORD: password },
    });
    try {
      await nexus.app.listen({ host: config.host, port: config.port }); // as src/index.ts does
      const addr = nexus.app.server.address();
      expect(addr && typeof addr === 'object' ? addr.address : addr).toBe('127.0.0.1');
      // Fastify keeps extra bindings for "localhost"; there must be none.
      expect(nexus.app.addresses().map((a) => (typeof a === 'string' ? a : a.address))).toEqual([
        '127.0.0.1',
      ]);
      const login = await nexus.app.inject({
        method: 'POST',
        url: `${API_PREFIX}/auth/login`,
        payload: { username: 'admin', password, clientType: 'android' },
      });
      const info = ServerInfo.parse(
        (
          await nexus.app.inject({
            method: 'GET',
            url: `${API_PREFIX}/server/info`,
            headers: { authorization: `Bearer ${login.json().token}` },
          })
        ).json(),
      );
      expect(info.lan).toBe(false);
      expect(info.mdns).toBe(false);
      for (const u of info.urls) expect(new URL(u).hostname).toBe('127.0.0.1');
    } finally {
      await nexus.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('[NFR-SEC-07] NEXUS_LAN=1 (or true) selects 0.0.0.0; anything else stays on loopback (not listened on)', () => {
    expect(loadConfig({ NEXUS_LAN: '1' }).host).toBe('0.0.0.0');
    expect(loadConfig({ NEXUS_LAN: 'true' }).host).toBe('0.0.0.0');
    expect(loadConfig({ NEXUS_LAN: '1', NEXUS_HOST: '127.0.0.1' }).host).toBe('0.0.0.0');
    for (const v of ['0', 'false', '', 'yes', 'on', 'TRUE', ' 1'])
      expect(loadConfig({ NEXUS_LAN: v }), `NEXUS_LAN=${JSON.stringify(v)}`).toMatchObject({
        host: '127.0.0.1',
        lan: false,
      });
  });

  // FINDING TST-003-F8 (low): loadConfig uses `env.NEXUS_HOST ?? '127.0.0.1'`, so a blank
  // `NEXUS_HOST=` line in .env gives host "" — and Fastify passes "" to net.Server.listen, which
  // treats a falsy host as "all interfaces". The same holds for NEXUS_HOST=0.0.0.0 without
  // NEXUS_LAN=1: the hub is reachable from the LAN while server/info reports lan:false and no LAN
  // URLs, and mDNS is off. Established by reading config.ts and fastify/lib/server.js; not run, so
  // the test suite never listens on the LAN. Fix: treat "" like unset (`|| '127.0.0.1'`), and
  // either refuse a non-loopback NEXUS_HOST unless NEXUS_LAN=1 or log a warning and report lan:true.
  it('[NFR-SEC-07][TST-003-F8] a blank NEXUS_HOST falls back to loopback', () => {
    expect(loadConfig({ NEXUS_HOST: '' }).host).toBe('127.0.0.1');
  });

  // FINDING TST-003-F12 (low): the hub accepts any Host header, so a DNS-rebinding page (a site
  // whose name the attacker re-points at 127.0.0.1) can talk to a loopback-only hub from the
  // owner's browser. Cookies stay with the real host, so it only reaches the public routes, but:
  // it can read /health (version), try passwords at 10/min, and burn the 10/min login budget of
  // 127.0.0.1 that the owner's own browser shares (login lock-out). Fix: in local-only mode accept
  // only Host values for loopback names/addresses (and in LAN mode the hub's LAN IPs and mDNS
  // name); refuse others with 421 or 403 before routing.
  it('[NFR-SEC-07][TST-003-F12] a request with a foreign Host (DNS rebinding) is refused', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-sec-host-'));
    const config = {
      ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
      webDistDir: path.join(dataDir, 'none'),
    };
    const nexus = await createNexusApp(config, { env: {} });
    try {
      const res = await nexus.app.inject({
        method: 'GET',
        url: `${API_PREFIX}/health`,
        headers: { host: 'rebind.attacker.example:3000' },
      });
      expect(res.statusCode).not.toBe(200);
    } finally {
      await nexus.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
