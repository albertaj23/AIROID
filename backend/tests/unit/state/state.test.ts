import { describe, expect, it } from 'vitest';
import { DeviceState } from '@nexus/contracts';
import { createStateModule } from '../../../src/modules/state/index.js';
import type { ModuleDeps } from '../../../src/server/deps.js';
import { buildTestApp } from '../../helpers/test-app.js';
import { addDevice } from '../protocol/fixtures.js';

describe('state module', async () => {
  let deps!: ModuleDeps;
  const t = await buildTestApp((d) => {
    deps = d;
    return createStateModule(d);
  });
  const state = t.module;
  const since = () => {
    const n = t.events.length;
    return () => t.events.slice(n);
  };

  it('[NFR-REL-04] applyReported bumps the version and publishes device.state with changed names', () => {
    const d = addDevice(deps, { profile: 'light' }, false);
    const ev = since();
    const r = state.applyReported(d.id, { brightness: 10, power: false })!;
    expect(r.state.version).toBe(1);
    expect(r.state.reported.brightness).toBe(10);
    expect(ev()).toEqual([
      expect.objectContaining({ type: 'device.state', changed: ['brightness'], state: r.state }),
    ]);
  });

  it('[FR-RT-05] a change that alters nothing is a noop: no version bump, no event', () => {
    const d = addDevice(deps, { profile: 'light' }, false);
    const ev = since();
    const r = state.applyReported(d.id, { power: false })!;
    expect(r.noop).toBe(true);
    expect(r.state.version).toBe(0);
    expect(state.clearDesired(d.id, 'all')!.noop).toBe(true);
    expect(ev()).toEqual([]);
  });

  it('[NFR-REL-04] desired is tracked separately from reported and each change bumps the version', () => {
    const d = addDevice(deps, { profile: 'light' }, false);
    const ev = since();
    const a = state.setDesired(d.id, { brightness: 42 })!;
    expect(a.state).toMatchObject({ version: 1, desired: { brightness: 42 } });
    expect(a.state.reported.brightness).toBe(80);
    const b = state.apply(d.id, { reported: { brightness: 42 }, clearDesired: ['brightness'] })!;
    expect(b.state).toMatchObject({ version: 2, desired: {}, reported: { brightness: 42 } });
    state.setDesired(d.id, { power: true, brightness: 1 });
    const c = state.clearDesired(d.id, 'all')!;
    expect(c.state.desired).toEqual({});
    expect(ev().map((e) => e.type)).toEqual([
      'device.state',
      'device.state',
      'device.state',
      'device.state',
    ]);
    expect(ev()[0]).toMatchObject({ changed: [] });
  });

  it('[FR-RT-05] setStatus publishes device.status with the state version and no device.state', () => {
    const d = addDevice(deps, { profile: 'plug' }, false);
    const ev = since();
    const r = state.setStatus(d.id, 'offline')!;
    expect(r.statusChanged).toBe(true);
    expect(ev()).toEqual([
      expect.objectContaining({
        type: 'device.status',
        deviceId: d.id,
        status: 'offline',
        version: 1,
      }),
    ]);
    expect(state.setStatus(d.id, 'offline')!.noop).toBe(true);
    expect(deps.repos.devices.get(d.id)!.status).toBe('offline');
    // status + reported in one change → both events, same version
    const ev2 = since();
    const both = state.apply(d.id, { status: 'online', reported: { power: true } })!;
    expect(ev2()).toEqual([
      expect.objectContaining({ type: 'device.state', changed: ['power'] }),
      expect.objectContaining({
        type: 'device.status',
        status: 'online',
        version: both.state.version,
      }),
    ]);
  });

  it('[NFR-REL-04] unknown devices return undefined and publish nothing', () => {
    const ev = since();
    expect(state.applyReported('dev_unknown', { power: true })).toBeUndefined();
    expect(state.setStatus('dev_unknown', 'online')).toBeUndefined();
    expect(state.get('dev_unknown')).toBeUndefined();
    expect(ev()).toEqual([]);
  });

  it('[FR-UI-04] GET /devices/:id/state returns the contract DeviceState, 404 when unknown', async () => {
    const d = addDevice(deps, { profile: 'speaker' }, false);
    state.setDesired(d.id, { volume: 70 });
    const res = await t.inject({ method: 'GET', url: `/api/v1/devices/${d.id}/state` });
    expect(res.statusCode).toBe(200);
    const body = DeviceState.parse(res.json());
    expect(body).toMatchObject({ deviceId: d.id, version: 1, desired: { volume: 70 } });
    expect(state.get(d.id)).toEqual(body);
    const missing = await t.inject({
      method: 'GET',
      url: '/api/v1/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ/state',
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
  });

  it('[NFR-REL-04] the module closes cleanly', async () => {
    await t.close();
  });
});
