/**
 * BE-012 black-box on the production build with UDP and a relay configured (NFR-SEC-02): device
 * keys, the relay secret and the hub secret key never reach a log line or a later response.
 */
import '../../src/net-guard.setup.js';
import { randomBytes } from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_PREFIX, ServerInfo, UdpDeviceCredentials } from '@nexus/contracts';
import { startSecurityHub } from '../../src/security/hub.js';
import { findSecrets, type Secret } from '../../src/security/secrets.js';

describe('UDP secrets (NFR-SEC-02)', () => {
  it('[NFR-SEC-02] no device key, relay secret or hub key in logs or later responses', async () => {
    // Stands in for the relay: it only has to receive the registration.
    const relay = dgram.createSocket('udp4');
    await new Promise<void>((r) => relay.bind(0, '127.0.0.1', () => r()));
    const registered = new Promise<Buffer>((r) => relay.once('message', (m) => r(m)));
    const secret = randomBytes(32).toString('base64url');
    const hub = await startSecurityHub({
      NEXUS_UDP_PORT: '0',
      NEXUS_RELAY_URL: `udp://127.0.0.1:${relay.address().port}`,
      NEXUS_RELAY_HUB_ID: randomBytes(16).toString('hex'),
      NEXUS_RELAY_SECRET: secret,
      NEXUS_LOG_LEVEL: 'debug',
    });
    try {
      expect((await registered).subarray(0, 4).toString()).toBe('NXR1');
      const token = await hub.login('android');
      const call = async (method: string, url: string, body?: unknown) => {
        const res = await fetch(`${hub.url}${API_PREFIX}${url}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, text: await res.text() };
      };
      const issued: UdpDeviceCredentials[] = [];
      for (const via of ['direct', 'relay']) {
        const res = await call('POST', '/devices/udp/provision', {
          name: `by ${via}`,
          type: 'plug',
          via,
        });
        expect(res.status, res.text).toBe(201);
        issued.push(UdpDeviceCredentials.parse(JSON.parse(res.text)));
      }
      const [first] = issued;
      const id = first!.device.id;
      const rotated = await call('POST', `/devices/${id}/udp/rotate-key`);
      expect(rotated.status).toBe(200);
      issued.push(UdpDeviceCredentials.parse(JSON.parse(rotated.text)));

      // The hub's data dir is the parent of the fake web root (see security/hub.ts).
      const keyFile = path.join(path.dirname(hub.web.dist), 'secret.key');
      const secrets: Secret[] = [
        { label: 'relay secret', value: secret },
        { label: 'hub secret key', value: fs.readFileSync(keyFile, 'utf8').trim() },
        ...issued.map((c, i) => ({ label: `device key ${i}`, value: c.key })),
      ];

      const later = [
        await call('GET', '/server/info'),
        await call('GET', '/devices?include=state'),
        await call('GET', `/devices/${id}`),
        await call('GET', '/events?limit=100'),
      ];
      const info = ServerInfo.parse(JSON.parse(later[0]!.text));
      expect(info.udp?.direct?.port).toBeGreaterThan(0);
      expect(info.udp?.relay).toBeDefined();
      expect((await call('DELETE', `/devices/${id}/udp/key`)).status).toBe(204);

      await hub.flushLogs();
      const leaks = [
        ...later.flatMap((r, i) => findSecrets(`response ${i}`, r.text, secrets)),
        ...findSecrets('log', hub.hub.logs(), secrets),
      ];
      expect(leaks).toEqual([]);
      expect(hub.hub.netViolations()).toEqual([]);
    } finally {
      await hub.dispose();
      relay.close();
    }
  }, 240_000);
});
