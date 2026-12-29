import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, ServerInfo } from '@nexus/contracts';
import type { DomainEventOf } from '../../../src/core/bus.js';
import { loadConfig } from '../../../src/server/config.js';
import {
  createNetworkModule,
  DEFAULT_INTERFACE_POLL_MS,
  type InterfaceTable,
  type NetworkModule,
} from '../../../src/modules/network/index.js';
import { buildTestApp, type TestApp } from '../../helpers/test-app.js';
import {
  fakeAdvertiser,
  HOTSPOT_TABLE,
  MACOS_TABLE,
  OFFLINE_TABLE,
  switchableInterfaces,
  type FakeAdvertiser,
} from './fixtures.js';

const BOOT = 'boot_01JF8Z3W5Q9V2K7M4N6P8R0001';

interface Setup {
  lan?: boolean;
  table?: InterfaceTable;
  port?: number | null;
  advertiserOk?: boolean;
  env?: NodeJS.ProcessEnv;
}

async function setup(opts: Setup = {}) {
  const ifaces = switchableInterfaces(opts.table ?? MACOS_TABLE);
  const advertiser = fakeAdvertiser(opts.advertiserOk ?? true);
  let address: AddressInfo | null =
    opts.port === null ? null : { address: '0.0.0.0', family: 'IPv4', port: opts.port ?? 41234 };
  // NEXUS_HOST is applied after loadConfig: loadConfig now refuses non-loopback hosts without
  // NEXUS_LAN (TST-003-F8), but URL building must still handle a wildcard bind address.
  const { NEXUS_HOST, ...env } = opts.env ?? {};
  const loaded = loadConfig({
    NEXUS_DATA_DIR: '/nonexistent',
    NEXUS_PORT: '3000',
    ...(opts.lan ? { NEXUS_LAN: '1' } : {}),
    ...env,
  });
  const config = NEXUS_HOST ? { ...loaded, host: NEXUS_HOST } : loaded;
  const t: TestApp<NetworkModule> = await buildTestApp(
    (deps) =>
      createNetworkModule(deps, {
        bootId: BOOT,
        version: '9.9.9',
        boundAddress: () => address,
        interfaces: ifaces.source,
        advertiser,
        serviceName: 'Nexus hub (test)',
      }),
    { config },
  );
  const statuses = () =>
    t.events.filter((e): e is DomainEventOf<'server.status'> => e.type === 'server.status');
  return {
    t,
    net: t.module,
    ifaces,
    advertiser: advertiser as FakeAdvertiser,
    statuses,
    setAddress: (a: AddressInfo | null) => (address = a),
  };
}

const getInfo = async (t: TestApp<NetworkModule>) => {
  const res = await t.inject({ method: 'GET', url: '/api/v1/server/info' });
  expect(res.statusCode).toBe(200);
  return ServerInfo.parse(res.json());
};

describe('network module: loopback mode (default)', () => {
  it('[NFR-SEC-07] /server/info lists only the loopback URL with the bound port; no mDNS', async () => {
    const { t, net, advertiser } = await setup();
    net.listening();
    const info = await getInfo(t);
    expect(info).toEqual({
      name: 'nexus',
      version: '9.9.9',
      protocolVersion: PROTOCOL_VERSION,
      bootId: BOOT,
      startedAt: '2026-12-23T10:00:00.000Z',
      lan: false,
      urls: ['http://127.0.0.1:41234'],
      mdns: false,
    });
    expect(advertiser.published).toEqual([]);
    expect(t.deps.clock.pendingTimers()).toBe(0);
    await t.close();
    expect(advertiser.unpublished).toBe(0);
  });

  it('[NFR-SEC-07] before listen the configured port is used; IPv6 and wildcard hosts become valid URLs', async () => {
    const a = await setup({ port: null });
    expect(a.net.urls()).toEqual(['http://127.0.0.1:3000']);
    a.setAddress('/tmp/nexus.sock' as unknown as AddressInfo);
    expect(a.net.port()).toBe(3000);
    await a.t.close();
    const b = await setup({ env: { NEXUS_HOST: '::1' } });
    expect(b.net.urls()).toEqual(['http://[::1]:41234']);
    ServerInfo.parse(b.net.info());
    await b.t.close();
    const c = await setup({ env: { NEXUS_HOST: '0.0.0.0' } });
    expect(c.net.urls()).toEqual(['http://127.0.0.1:41234']);
    await c.t.close();
  });
});

describe('network module: LAN mode', () => {
  it('[SRS-8.1][FR-UI-07] /server/info lists filtered LAN URLs (en* first) and matches the contract', async () => {
    const { t, net } = await setup({ lan: true });
    net.listening();
    const info = await getInfo(t);
    expect(info.lan).toBe(true);
    expect(info.mdns).toBe(true);
    expect(info.urls).toEqual(['http://10.0.0.7:41234', 'http://192.168.1.20:41234']);
    await t.close();
  });

  it('[FR-DISC-03][SRS-8.3] advertises _nexus._tcp on the bound port when listening, unpublishes on stop', async () => {
    const { t, net, advertiser } = await setup({ lan: true });
    expect(advertiser.published).toEqual([]); // nothing before the server is bound
    net.listening();
    net.listening(); // idempotent
    expect(advertiser.published).toEqual([
      {
        name: 'Nexus hub (test)',
        type: 'nexus',
        protocol: 'tcp',
        port: 41234,
        txt: { version: '9.9.9', protocol: String(PROTOCOL_VERSION), api: '/api/v1' },
      },
    ]);
    expect(JSON.stringify(advertiser.published)).not.toMatch(/token|password|secret/i);
    await t.close();
    expect(advertiser.unpublished).toBe(1);
    expect(advertiser.active).toBe(false);
    expect(net.info().mdns).toBe(false);
  });

  it('[SRS-8.3] a failed advertisement is reported as mdns:false and the hub keeps working', async () => {
    const { t, net, advertiser } = await setup({ lan: true, advertiserOk: false });
    net.listening();
    expect((await getInfo(t)).mdns).toBe(false);
    await t.close();
    expect(advertiser.unpublished).toBe(0);
  });

  it('[FR-UI-07][SRS-8.2] publishes server.status when the URL list changes (Clock-driven poll)', async () => {
    const { t, net, ifaces, statuses } = await setup({ lan: true });
    net.listening();
    expect(statuses()).toHaveLength(1);
    expect(statuses()[0]).toMatchObject({
      status: 'ok',
      urls: ['http://10.0.0.7:41234', 'http://192.168.1.20:41234'],
    });

    t.deps.clock.advance(DEFAULT_INTERFACE_POLL_MS); // unchanged → no event
    expect(statuses()).toHaveLength(1);

    ifaces.set(HOTSPOT_TABLE); // phone hotspot replaces Wi-Fi
    t.deps.clock.advance(DEFAULT_INTERFACE_POLL_MS - 1);
    expect(statuses()).toHaveLength(1);
    t.deps.clock.advance(1);
    expect(statuses()).toHaveLength(2);
    expect(statuses()[1]).toMatchObject({
      status: 'ok',
      urls: ['http://172.20.10.4:41234'],
      at: '2026-12-23T10:00:20.000Z',
    });
    expect((await getInfo(t)).urls).toEqual(['http://172.20.10.4:41234']);

    ifaces.set(OFFLINE_TABLE); // Wi-Fi off → degraded, no URLs
    t.deps.clock.advance(DEFAULT_INTERFACE_POLL_MS);
    expect(statuses()[2]).toMatchObject({ status: 'degraded', urls: [] });

    ifaces.set(HOTSPOT_TABLE);
    net.refresh(); // explicit refresh works too
    expect(statuses()[3]).toMatchObject({ status: 'ok', urls: ['http://172.20.10.4:41234'] });
    await t.close();
  });

  it('[FR-UI-07] publishes shutting_down once on stop and clears the poll timer', async () => {
    const { t, net, ifaces, statuses } = await setup({ lan: true });
    net.listening();
    expect(t.deps.clock.pendingTimers()).toBe(1);
    net.shuttingDown(); // index.ts announces before closing
    await t.close();
    const last = statuses().at(-1)!;
    expect(last).toMatchObject({ status: 'shutting_down', urls: [] });
    expect(statuses().filter((s) => s.status === 'shutting_down')).toHaveLength(1);
    expect(t.deps.clock.pendingTimers()).toBe(0);

    const before = statuses().length;
    ifaces.set(HOTSPOT_TABLE);
    net.refresh();
    net.listening();
    t.deps.clock.advance(DEFAULT_INTERFACE_POLL_MS * 3);
    expect(statuses()).toHaveLength(before);
    await net.stop?.(); // second stop is a no-op
  });

  it('[SRS-8.2] an interface read error yields no URLs instead of crashing', async () => {
    const { t, net } = await setup({
      lan: true,
      table: new Proxy(
        {},
        {
          ownKeys: () => {
            throw new Error('boom');
          },
        },
      ),
    });
    expect(net.urls()).toEqual([]);
    await t.close();
  });
});
