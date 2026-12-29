/**
 * BE-012 (ADR-0013) on the real composition root with in-test devices over loopback UDP: the same
 * life cycle directly and through a relay.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EventPage, UdpDeviceCredentials } from '@nexus/contracts';
import { TestDevice, TestRelay, until } from '../../helpers/udp.js';
import { startUdpHub, type UdpHub } from '../../helpers/udp-hub.js';

const HUB_ID = '00112233445566778899aabbccddeeff';
const secret = randomBytes(32);

describe.each(['direct', 'relay'] as const)('UDP devices, %s', (via) => {
  let hub: UdpHub;
  let relay: TestRelay | undefined;
  let creds: UdpDeviceCredentials;
  let device: TestDevice;
  let id: string;
  let port: number;
  const devices: TestDevice[] = [];

  const newDevice = (key: string, deviceId = id) => {
    const d = new TestDevice({ deviceId, key, port, ...(relay ? { hubId: HUB_ID } : {}) });
    devices.push(d);
    return d;
  };
  const status = async () => (await hub.device(id)).status;
  const online = () => until('online', async () => (await status()) === 'online');
  const offline = () => until('offline', async () => (await status()) === 'offline');

  beforeAll(async () => {
    const timing = {
      NEXUS_UDP_OFFLINE_AFTER_MS: '600',
      NEXUS_COMMAND_TIMEOUT_MS: '1500',
    };
    if (via === 'relay') {
      relay = await TestRelay.start(secret);
      hub = await startUdpHub({
        ...timing,
        NEXUS_RELAY_URL: `udp://127.0.0.1:${relay.port}`,
        NEXUS_RELAY_HUB_ID: HUB_ID,
        NEXUS_RELAY_SECRET: secret.toString('base64url'),
      });
      await until('registration', () => relay!.registrations > 0);
      port = relay.port;
    } else {
      hub = await startUdpHub({ ...timing, NEXUS_UDP_PORT: '0' });
      port = (await hub.info()).udp!.direct!.port;
    }
  });
  afterAll(async () => {
    for (const d of devices) await d.close();
    await hub.dispose();
    await relay?.close();
  });

  it('[FR-DEV-01] provision: key once, connect details, no key in the device or its events', async () => {
    creds = await hub.provision(via);
    id = creds.device.id;
    expect(creds.connect).toEqual(
      via === 'direct'
        ? { mode: 'direct', host: '127.0.0.1', port }
        : { mode: 'relay', host: '127.0.0.1', port, hubId: HUB_ID },
    );
    expect(creds.device).toMatchObject({
      connection: 'udp',
      capabilities: [],
      adapterConfig: { via },
    });
    for (const url of [`/devices/${id}`, '/devices', '/events?limit=50', '/server/info']) {
      const res = await hub.api({ method: 'GET', url });
      expect(res.body, url).not.toContain(creds.key);
      expect(res.body, url).not.toContain(secret.toString('base64url'));
    }
  });

  it('[NFR-SEC-02] the key is stored encrypted, the master key file is 0600', () => {
    const record = hub.deps.repos.udpKeys.get(id)!;
    const raw = Buffer.from(creds.key, 'base64url');
    expect(Buffer.from(record.ciphertext, 'base64').includes(raw)).toBe(false);
    const file = path.join(hub.dataDir, 'secret.key');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    for (const f of fs.readdirSync(hub.dataDir).filter((n) => n.startsWith('nexus.db')))
      expect(fs.readFileSync(path.join(hub.dataDir, f)).includes(raw), f).toBe(false);
  });

  it('[FR-DISC-03] hello fills capabilities and state and marks the device online', async () => {
    device = newDevice(creds.key);
    expect(await device.connect()).toBe(true);
    await online();
    const d = await hub.device(id);
    expect(d.capabilities.map((c) => c.name)).toEqual(['power', 'brightness']);
    expect(d.state!.reported).toEqual({ power: false, brightness: 10 });
    const events = EventPage.parse(
      (await hub.api({ method: 'GET', url: `/events?deviceId=${id}&limit=50` })).json(),
    );
    expect(events.items.map((e) => e.type)).toEqual(
      expect.arrayContaining(['device.registered', 'device.updated']),
    );
  });

  it('[NFR-REL-02] a heartbeat is answered; a repeated hello changes nothing', async () => {
    const before = await hub.device(id);
    const count = async () =>
      EventPage.parse((await hub.api({ method: 'GET', url: '/events?limit=200' })).json()).items
        .length;
    const events = await count();
    device.hello();
    device.hello();
    const heard = device.heartbeats;
    device.send({ t: 'hb' });
    // The echo answers the hb, so the hellos before it have been handled.
    await until('hb echo', () => device.heartbeats > heard);
    expect(await hub.device(id)).toEqual(before);
    expect(await count()).toBe(events);
    expect((await hub.info()).udp?.relayStatus).toBe(via === 'relay' ? 'active' : undefined);
  });

  it('[FR-CMD-01] a command round-trips', async () => {
    device.startHeartbeat(100);
    const record = await hub.command(id, 'brightness', 70);
    expect(record.status).toBe('succeeded');
    expect(device.applied).toEqual([record.id]);
    expect((await hub.device(id)).state).toMatchObject({
      reported: { brightness: 70 },
      desired: {},
    });
  });

  it('[FR-CMD-04] a refusing device → failed with its reason; a silent one → timed_out', async () => {
    device.mode = 'refuse';
    const refused = await hub.command(id, 'power', true);
    expect(refused).toMatchObject({
      status: 'failed',
      error: { code: 'ADAPTER_ERROR', message: 'jammed' },
    });
    device.mode = 'silent';
    const before = device.received;
    const lost = await hub.command(id, 'power', true);
    expect(lost).toMatchObject({ status: 'timed_out', error: { code: 'ADAPTER_TIMEOUT' } });
    // Sent at 0, 250 and 750 ms within the 1500 ms timeout.
    expect(device.received - before).toBeGreaterThanOrEqual(3);
    device.mode = 'ok';
    expect((await hub.device(id)).state!.desired).toEqual({});
  });

  it('[FR-RT-05] `state` updates the reported state; values the capabilities refuse are dropped', async () => {
    device.report({ brightness: 33 });
    await until('state', async () => (await hub.device(id)).state!.reported.brightness === 33);
    device.report({ brightness: 4000, power: true, unknown: 1 });
    await until('state', async () => (await hub.device(id)).state!.reported.power === true);
    expect((await hub.device(id)).state!.reported).toEqual({ power: true, brightness: 33 });
    delete device.state.unknown;
    device.state.brightness = 33;
  });

  it('[NFR-REL-02] silence → offline; commands fail DEVICE_OFFLINE; a heartbeat brings it back', async () => {
    device.stopHeartbeat();
    await offline();
    expect((await hub.command(id, 'power', false)).error?.code).toBe('DEVICE_OFFLINE');
    device.startHeartbeat(100);
    await online();
  });

  it('[NFR-SEC-02] rotate: the session is dropped and the old key refused', async () => {
    const res = await hub.api({ method: 'POST', url: `/devices/${id}/udp/rotate-key` });
    expect(res.status).toBe(200);
    const next = UdpDeviceCredentials.parse(res.json());
    expect(next.key).not.toBe(creds.key);
    expect(next.connect).toEqual(creds.connect);
    // The old session's heartbeats are not heard any more.
    await offline();
    device.stopHeartbeat();
    expect(await newDevice(creds.key).connect(800)).toBe(false);
    expect(await status()).toBe('offline');
    creds = next;
    device = newDevice(creds.key);
    expect(await device.connect()).toBe(true);
    await online();
    device.startHeartbeat(100);
    expect((await hub.command(id, 'power', false)).status).toBe('succeeded');
  });

  it('[FR-DEV-05] revoke: offline for good, idempotent', async () => {
    const url = `/devices/${id}/udp/key`;
    expect((await hub.api({ method: 'DELETE', url })).status).toBe(204);
    await offline();
    expect((await hub.api({ method: 'DELETE', url })).status).toBe(204);
    device.stopHeartbeat();
    expect(await newDevice(creds.key).connect(800)).toBe(false);
    expect(await status()).toBe('offline');
  });

  it('[FR-DEV-05] deleting the device drops its key and session', async () => {
    const extra = await hub.provision(via, 'Spare');
    const spare = newDevice(extra.key, extra.device.id);
    expect(await spare.connect()).toBe(true);
    const url = `/devices/${extra.device.id}`;
    expect((await hub.api({ method: 'DELETE', url })).status).toBe(204);
    expect(hub.deps.repos.udpKeys.get(extra.device.id)).toBeUndefined();
    expect(await spare.connect(800)).toBe(false);
  });

  it('[NFR-REL-03] a restart keeps the key; the hub says CLOSE on the way down', async () => {
    const extra = await hub.provision(via, 'Keeper');
    const keeper = newDevice(extra.key, extra.device.id);
    expect(await keeper.connect()).toBe(true);
    await until('online', async () => (await hub.device(extra.device.id)).status === 'online');
    await hub.app.close();
    await until('close', () => keeper.session === null);
    const again = await startUdpHub(hub.env);
    try {
      if (via === 'direct') port = (await again.info()).udp!.direct!.port;
      const back = newDevice(extra.key, extra.device.id);
      if (relay) await until('registration', () => relay!.registrations > 1);
      expect((await again.device(extra.device.id)).status).toBe('offline');
      expect(await back.connect()).toBe(true);
      await until('online', async () => (await again.device(extra.device.id)).status === 'online');
    } finally {
      await again.app.close();
    }
  });
});

describe('UDP routes', () => {
  let hub: UdpHub;
  beforeAll(async () => {
    hub = await startUdpHub({});
  });
  afterAll(() => hub.dispose());

  it('[NFR-SEC-01] without UDP configured: 422, nothing registered, no udp in server info', async () => {
    for (const via of ['direct', 'relay']) {
      const res = await hub.api({
        method: 'POST',
        url: '/devices/udp/provision',
        payload: { name: 'x', type: 'light', via },
      });
      expect(res.status).toBe(422);
    }
    expect((await hub.info()).udp).toBeUndefined();
    expect(hub.deps.repos.devices.list()).toEqual([]);
    expect(fs.existsSync(path.join(hub.dataDir, 'secret.key'))).toBe(false);
  });

  it('[FR-DEV-01] a udp device cannot be created without provisioning', async () => {
    const res = await hub.api({
      method: 'POST',
      url: '/devices',
      payload: {
        name: 'x',
        type: 'light',
        connection: 'udp',
        capabilities: [{ name: 'power', type: 'boolean', writable: true }],
      },
    });
    expect(res.status).toBe(422);
  });

  it('[NFR-SEC-01] members get 403 and no udp details', async () => {
    const created = await hub.api({
      method: 'POST',
      url: '/users',
      payload: { username: 'maya', password: 'member-password-1', role: 'member' },
    });
    expect(created.status).toBe(201);
    const member = await hub.login('maya', 'member-password-1');
    const id = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001';
    for (const [method, url] of [
      ['POST', '/devices/udp/provision'],
      ['POST', `/devices/${id}/udp/rotate-key`],
      ['DELETE', `/devices/${id}/udp/key`],
    ] as const) {
      const res = await hub.call(member, {
        method,
        url,
        ...(url.endsWith('provision')
          ? { payload: { name: 'x', type: 'light', via: 'direct' } }
          : {}),
      });
      expect(res.status, url).toBe(403);
    }
  });

  it('[FR-DEV-04] rotate and revoke: 404 unknown, 422 for a simulated device', async () => {
    const sim = await hub.api({
      method: 'POST',
      url: '/devices',
      payload: {
        name: 'Sim',
        type: 'light',
        connection: 'simulator',
        capabilities: [{ name: 'power', type: 'boolean', writable: true }],
      },
    });
    const simId = sim.json<{ id: string }>().id;
    for (const [id, want] of [
      ['dev_01JF8Z3W5Q9V2K7M4N6P8R0001', 404],
      [simId, 422],
    ] as const) {
      expect((await hub.api({ method: 'POST', url: `/devices/${id}/udp/rotate-key` })).status).toBe(
        want,
      );
      expect((await hub.api({ method: 'DELETE', url: `/devices/${id}/udp/key` })).status).toBe(
        want,
      );
    }
  });
});
