import { describe, expect, it } from 'vitest';
import type { AdapterType, Device } from '@nexus/contracts';
import { Device as DeviceSchema, SimulatorProfileList } from '@nexus/contracts';
import type { AdapterContext, AdapterFactory, DeviceAdapter } from '../../../src/core/adapter.js';
import {
  createSimulatorAdapter,
  type SimulatorAdapter,
} from '../../../src/adapters/simulator/index.js';
import { createProtocolModule } from '../../../src/modules/protocol/index.js';
import { createStateModule } from '../../../src/modules/state/index.js';
import type { ModuleDeps } from '../../../src/server/deps.js';
import { buildTestApp, makeDeps } from '../../helpers/test-app.js';
import { addDevice, settle } from './fixtures.js';

interface FakeOpts {
  type?: AdapterType;
  connectThrows?: boolean;
  attachThrows?: boolean;
  executeThrows?: boolean;
  detachThrows?: boolean;
  disconnectThrows?: boolean;
}
function fakeAdapter(opts: FakeOpts = {}) {
  const log: string[] = [];
  let ctx!: AdapterContext;
  const factory: AdapterFactory = (c) => {
    ctx = c;
    const a: DeviceAdapter = {
      type: opts.type ?? 'mqtt',
      async connect() {
        log.push('connect');
        if (opts.connectThrows) throw new Error('broker unreachable');
      },
      async disconnect() {
        log.push('disconnect');
        if (opts.disconnectThrows) throw new Error('boom');
      },
      async attach(d) {
        log.push(`attach:${d.id}`);
        if (opts.attachThrows) throw new Error('no such device');
        return 'online';
      },
      async detach(id) {
        log.push(`detach:${id}`);
        if (opts.detachThrows) throw new Error('boom');
      },
      async getState() {
        return {};
      },
      async getCapabilities() {
        return [];
      },
      async executeCommand(id, cmd) {
        log.push(`exec:${id}:${cmd.capability}`);
        if (opts.executeThrows) throw new Error('socket closed');
        return { ok: true, reported: { [cmd.capability]: cmd.value } };
      },
    };
    return a;
  };
  return { factory, log, ctx: () => ctx };
}

type TestDeps = ReturnType<typeof makeDeps>;

function setup(factories: AdapterFactory[], deps: TestDeps = makeDeps()) {
  const events: string[] = [];
  const all: unknown[] = [];
  deps.bus.subscribe((e) => {
    events.push(e.type);
    all.push(e);
  });
  const state = createStateModule(deps);
  const protocol = createProtocolModule(deps, { adapterFactories: factories, state });
  return { deps, state, protocol, events, all };
}

let sim!: SimulatorAdapter;
const simFactory: AdapterFactory = (ctx) => (sim = createSimulatorAdapter(ctx));

describe('protocol module: registry and lifecycle', () => {
  it('[NFR-PORT-02] isAvailable is true only for registered adapter types', () => {
    const { protocol } = setup([simFactory]);
    expect(protocol.name).toBe('protocol');
    expect(protocol.isAvailable('simulator')).toBe(true);
    expect(protocol.isAvailable('mqtt')).toBe(false);
    expect(protocol.isAvailable('bluetooth')).toBe(false);
  });

  it('[NFR-MAINT-02] rejects two adapters of the same type', () => {
    expect(() => setup([simFactory, simFactory])).toThrow(/duplicate adapter/);
  });

  it('[NFR-MAINT-02] start attaches every stored device and sets its status', async () => {
    const deps = makeDeps();
    const a = addDevice(deps, { profile: 'light' }, false);
    const b = addDevice(
      deps,
      { profile: 'sensor', adapterConfig: { profile: 'sensor', online: false } },
      false,
    );
    const c = addDevice(deps, { profile: 'plug', connection: 'http' }, false);
    const { protocol, all } = setup([simFactory], deps);
    await protocol.start!();
    expect(deps.repos.devices.get(a.id)!.status).toBe('online');
    expect(deps.repos.devices.get(b.id)!.status).toBe('offline');
    expect(deps.repos.devices.get(c.id)!.status).toBe('offline'); // no http adapter registered
    expect(sim.has(a.id) && sim.has(b.id)).toBe(true);
    expect(all).toContainEqual(
      expect.objectContaining({
        type: 'device.status',
        deviceId: a.id,
        status: 'online',
        version: 1,
      }),
    );
    await protocol.stop!();
  });

  it('[NFR-MAINT-02] follows device.created and device.deleted on the bus', async () => {
    const { deps, protocol } = setup([simFactory]);
    await protocol.start!();
    const d = addDevice(deps, { profile: 'thermostat', adapterConfig: { profile: 'thermostat' } });
    await settle();
    expect(sim.has(d.id)).toBe(true);
    expect(deps.repos.devices.get(d.id)!.status).toBe('online');
    expect(deps.clock.pendingTimers()).toBe(1); // thermostat tick
    deps.repos.devices.delete(d.id);
    deps.bus.publish({
      type: 'device.deleted',
      deviceId: d.id,
      device: d,
      at: deps.clock.nowIso(),
    });
    await settle();
    expect(sim.has(d.id)).toBe(false);
    expect(deps.clock.pendingTimers()).toBe(0);
    await protocol.stop!();
  });

  it('[FR-SIM-04] device-originated changes go through the state module (version + 1)', async () => {
    const { deps, protocol, all } = setup([simFactory]);
    await protocol.start!();
    const d = addDevice(deps, {
      profile: 'thermostat',
      adapterConfig: { profile: 'thermostat', tickMs: 1000 },
      initialState: { target_c: 22, current_c: 21, mode: 'heat' },
    });
    await settle();
    const v0 = deps.repos.states.get(d.id)!.version;
    deps.clock.advance(1000);
    const st = deps.repos.states.get(d.id)!;
    expect(st.reported.current_c).toBe(21.5);
    expect(st.version).toBe(v0 + 1);
    expect(all.at(-1)).toMatchObject({ type: 'device.state', changed: ['current_c'] });
    await protocol.stop!();
  });

  it('[FR-LOG-03] an adapter that throws on connect marks its devices offline and never crashes', async () => {
    const deps = makeDeps();
    const fake = fakeAdapter({ type: 'mqtt', connectThrows: true });
    const d = addDevice(deps, { connection: 'mqtt', status: 'online' }, false);
    const { protocol, all } = setup([fake.factory, simFactory], deps);
    await expect(protocol.start!()).resolves.toBeUndefined();
    expect(deps.repos.devices.get(d.id)!.status).toBe('offline');
    expect(all).toContainEqual(
      expect.objectContaining({
        type: 'connection.failure',
        adapter: 'mqtt',
        message: expect.stringContaining('broker unreachable'),
      }),
    );
    expect(fake.log).not.toContain(`attach:${d.id}`);
    await protocol.stop!();
  });

  it('[FR-LOG-03] an adapter that throws on attach marks the device offline and publishes the failure', async () => {
    const fake = fakeAdapter({ type: 'mqtt', attachThrows: true });
    const { deps, protocol, all } = setup([fake.factory]);
    await protocol.start!();
    const d = addDevice(deps, { connection: 'mqtt' });
    await settle();
    expect(deps.repos.devices.get(d.id)!.status).toBe('offline');
    expect(all).toContainEqual(
      expect.objectContaining({ type: 'connection.failure', adapter: 'mqtt', deviceId: d.id }),
    );
    await protocol.stop!();
  });

  it('[FR-LOG-03] reportFailure publishes connection.failure with the adapter type', async () => {
    const fake = fakeAdapter({ type: 'bluetooth' });
    const { protocol, all } = setup([fake.factory]);
    fake.ctx().reportFailure(undefined, 'radio off');
    fake.ctx().reportFailure('dev_x', '');
    expect(all).toEqual([
      expect.objectContaining({
        type: 'connection.failure',
        adapter: 'bluetooth',
        message: 'radio off',
      }),
      expect.objectContaining({ deviceId: 'dev_x', message: 'adapter failure' }),
    ]);
    expect((all[0] as { deviceId?: string }).deviceId).toBeUndefined();
    // reports for unknown devices are ignored, not thrown
    expect(() => fake.ctx().reportState('dev_unknown', { power: true })).not.toThrow();
    expect(() => fake.ctx().reportStatus('dev_unknown', 'online')).not.toThrow();
    await protocol.stop!();
  });

  it('[NFR-MAINT-02] dispatch routes to the device adapter and contains adapter crashes', async () => {
    const ok = fakeAdapter({ type: 'mqtt' });
    const bad = fakeAdapter({ type: 'http', executeThrows: true });
    const { deps, protocol, all } = setup([ok.factory, bad.factory]);
    await protocol.start!();
    const m = addDevice(deps, { connection: 'mqtt' });
    const h = addDevice(deps, { connection: 'http' });
    const s = addDevice(deps, { connection: 'bluetooth' });
    await settle();
    expect(await protocol.dispatch(m.id, { capability: 'power', value: true })).toEqual({
      ok: true,
      reported: { power: true },
    });
    expect(await protocol.dispatch(h.id, { capability: 'power', value: true })).toMatchObject({
      ok: false,
      code: 'ADAPTER_ERROR',
      message: 'socket closed',
    });
    expect(all.at(-1)).toMatchObject({
      type: 'connection.failure',
      adapter: 'http',
      deviceId: h.id,
    });
    expect(await protocol.dispatch(s.id, { capability: 'power', value: true })).toMatchObject({
      ok: false,
      code: 'ADAPTER_ERROR',
    });
    expect(await protocol.dispatch('dev_nope', { capability: 'power', value: true })).toMatchObject(
      {
        ok: false,
        code: 'ADAPTER_ERROR',
      },
    );
    await protocol.stop!();
  });

  it('[NFR-MAINT-02] stop detaches, disconnects and unsubscribes; failures there are contained', async () => {
    const fake = fakeAdapter({ type: 'mqtt', detachThrows: true, disconnectThrows: true });
    const { deps, protocol, all } = setup([fake.factory, simFactory]);
    await protocol.start!();
    const m = addDevice(deps, { connection: 'mqtt' });
    const t = addDevice(deps, { profile: 'sensor', adapterConfig: { profile: 'sensor' } });
    await settle();
    expect(deps.clock.pendingTimers()).toBe(1);
    await expect(protocol.stop!()).resolves.toBeUndefined();
    expect(fake.log).toEqual(['connect', `attach:${m.id}`, `detach:${m.id}`, 'disconnect']);
    expect(sim.has(t.id)).toBe(false);
    expect(deps.clock.pendingTimers()).toBe(0);
    expect(all).toContainEqual(
      expect.objectContaining({ type: 'connection.failure', adapter: 'mqtt' }),
    );
    addDevice(deps, { connection: 'mqtt' });
    await settle();
    expect(fake.log).toHaveLength(4); // no longer listening
  });
});

describe('protocol module: simulator routes', async () => {
  let deps!: ModuleDeps;
  let rsim!: SimulatorAdapter;
  const t = await buildTestApp((d) => {
    deps = d;
    return createProtocolModule(d, {
      adapterFactories: [(ctx) => (rsim = createSimulatorAdapter(ctx))],
      state: createStateModule(d),
    });
  });

  it('[FR-SIM-01] [FR-SIM-02] GET /simulator/profiles lists the built-in profiles', async () => {
    const res = await t.inject({ method: 'GET', url: '/api/v1/simulator/profiles' });
    expect(res.statusCode).toBe(200);
    const body = SimulatorProfileList.parse(res.json());
    expect(body.items.map((p) => p.profile)).toEqual([
      'light',
      'plug',
      'thermostat',
      'sensor',
      'speaker',
    ]);
  });

  it('[FR-SIM-05] POST connectivity takes a simulated device offline and back online', async () => {
    const d = addDevice(deps, { profile: 'light' });
    await settle();
    const url = `/api/v1/simulator/devices/${d.id}/connectivity`;
    const off = await t.inject({ method: 'POST', url, payload: { online: false } });
    expect(off.statusCode).toBe(200);
    const body: Device = DeviceSchema.parse(off.json());
    expect(body.status).toBe('offline');
    const statusEvent = t.events.at(-1);
    expect(statusEvent).toMatchObject({
      type: 'device.status',
      deviceId: d.id,
      status: 'offline',
    });
    // The response carries the state, so clients can order the new status by its version.
    expect(body.state).toBeDefined();
    expect(body.state!.version).toBe((statusEvent as { version: number }).version);
    expect(await rsim.executeCommand(d.id, { capability: 'power', value: true })).toMatchObject({
      code: 'DEVICE_OFFLINE',
    });
    const on = await t.inject({ method: 'POST', url, payload: { online: true } });
    expect(on.json().status).toBe('online');
  });

  it('[FR-SIM-05] attaches a simulated device that is not attached yet', async () => {
    const d = addDevice(deps, { profile: 'speaker' }, false); // never announced
    expect(rsim.has(d.id)).toBe(false);
    const res = await t.inject({
      method: 'POST',
      url: `/api/v1/simulator/devices/${d.id}/connectivity`,
      payload: { online: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('offline');
    expect(rsim.has(d.id)).toBe(true);
  });

  it('[FR-SIM-05] 404 for an unknown device, 422 ADAPTER_UNAVAILABLE for a non-simulated one', async () => {
    const missing = await t.inject({
      method: 'POST',
      url: '/api/v1/simulator/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ/connectivity',
      payload: { online: false },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
    const d = addDevice(deps, { connection: 'mqtt' });
    const res = await t.inject({
      method: 'POST',
      url: `/api/v1/simulator/devices/${d.id}/connectivity`,
      payload: { online: false },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('ADAPTER_UNAVAILABLE');
  });

  it('[FR-SIM-05] 422 when no simulator adapter is registered', async () => {
    const t2 = await buildTestApp((d) =>
      createProtocolModule(d, { adapterFactories: [], state: createStateModule(d) }),
    );
    const d = addDevice(t2.deps, { profile: 'light' });
    const res = await t2.inject({
      method: 'POST',
      url: `/api/v1/simulator/devices/${d.id}/connectivity`,
      payload: { online: true },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('ADAPTER_UNAVAILABLE');
    await t2.close();
  });

  it('[NFR-MAINT-02] closing the app stops the adapters and leaves no timers', async () => {
    await t.close();
    expect(t.deps.clock.pendingTimers()).toBe(0);
  });
});
