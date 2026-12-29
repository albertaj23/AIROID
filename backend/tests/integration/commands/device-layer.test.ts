/**
 * Device layer end to end (in-process): commands → state → protocol → simulator adapter, over HTTP
 * with the real contract checks. FakeClock drives simulator latency, ticks and command timeouts.
 */
import { describe, expect, it } from 'vitest';
import { CommandRecord, DeviceState } from '@nexus/contracts';
import { createSimulatorAdapter } from '../../../src/adapters/simulator/index.js';
import { createCommandsModule } from '../../../src/modules/commands/index.js';
import { createProtocolModule } from '../../../src/modules/protocol/index.js';
import { createStateModule } from '../../../src/modules/state/index.js';
import type { NexusModule } from '../../../src/server/deps.js';
import { buildTestApp } from '../../helpers/test-app.js';
import { addDevice, settle } from '../../unit/protocol/fixtures.js';

async function deviceLayer() {
  const t = await buildTestApp((deps): NexusModule => {
    const state = createStateModule(deps);
    const protocol = createProtocolModule(deps, {
      adapterFactories: [createSimulatorAdapter],
      state,
    });
    const commands = createCommandsModule(deps, { state, protocol });
    const modules = [state, protocol, commands];
    return {
      name: 'device-layer',
      routes: async (scope) => {
        for (const m of modules) await m.routes?.(scope);
      },
      start: async () => {
        for (const m of modules) await m.start?.();
      },
      stop: async () => {
        for (const m of [...modules].reverse()) await m.stop?.();
      },
    };
  });
  const { clock } = t.deps;
  /** Sends a request and advances the clock in steps until it answers. */
  const run = async (opts: Parameters<typeof t.inject>[0], stepMs = 10, maxMs = 20_000) => {
    const p = t.inject(opts);
    let answered = false;
    void p.then(() => (answered = true));
    for (let waited = 0; waited <= maxMs && !answered; waited += stepMs) {
      await settle();
      if (!answered) clock.advance(stepMs);
    }
    return p;
  };
  return { t, clock, run, deps: t.deps };
}

describe('device layer integration (protocol + simulator + state + commands)', () => {
  it('[FR-CMD-01] [FR-CMD-06] [FR-SIM-03] a command reaches the simulator and syncs state', async () => {
    const { t, run, deps, clock } = await deviceLayer();
    const d = addDevice(deps, {
      profile: 'light',
      adapterConfig: { profile: 'light', latencyMs: 200 },
    });
    await settle();
    expect(deps.repos.devices.get(d.id)!.status).toBe('online');
    const start = clock.now().getTime();
    const res = await run({
      method: 'POST',
      url: `/api/v1/devices/${d.id}/commands`,
      payload: { type: 'set', capability: 'brightness', value: 25 },
    });
    expect(res.statusCode).toBe(200);
    const rec = CommandRecord.parse(res.json());
    expect(rec.status).toBe('succeeded');
    expect(clock.now().getTime() - start).toBeGreaterThanOrEqual(200);
    const st = DeviceState.parse(
      (await t.inject({ method: 'GET', url: `/api/v1/devices/${d.id}/state` })).json(),
    );
    expect(st).toMatchObject({
      reported: { brightness: 25 },
      desired: {},
      version: rec.resultVersion,
    });

    const tog = await run({
      method: 'POST',
      url: `/api/v1/devices/${d.id}/commands`,
      payload: { type: 'toggle', capability: 'power' },
    });
    expect(tog.json().status).toBe('succeeded');
    expect(deps.repos.states.get(d.id)!.reported.power).toBe(true);
    await t.close();
    expect(clock.pendingTimers()).toBe(0);
  });

  it("[FR-SIM-03] a plug's power_w is synced with power through the command result", async () => {
    const { t, run, deps } = await deviceLayer();
    const d = addDevice(deps, { profile: 'plug' });
    await settle();
    await run({
      method: 'POST',
      url: `/api/v1/devices/${d.id}/commands`,
      payload: { type: 'set', capability: 'power', value: true },
    });
    const st = deps.repos.states.get(d.id)!;
    expect(st.reported.power).toBe(true);
    expect(st.reported.power_w as number).toBeGreaterThan(50);
    await t.close();
  });

  it('[FR-SIM-05] [FR-CMD-07] an offline simulated device fails commands with DEVICE_OFFLINE', async () => {
    const { t, run, deps } = await deviceLayer();
    const d = addDevice(deps, { profile: 'speaker' });
    await settle();
    const off = await t.inject({
      method: 'POST',
      url: `/api/v1/simulator/devices/${d.id}/connectivity`,
      payload: { online: false },
    });
    expect(off.json().status).toBe('offline');
    const res = await run({
      method: 'POST',
      url: `/api/v1/devices/${d.id}/commands`,
      payload: { type: 'set', capability: 'volume', value: 10 },
    });
    expect(res.json()).toMatchObject({ status: 'failed', error: { code: 'DEVICE_OFFLINE' } });
    await t.close();
  });

  it('[FR-CMD-07] simulator failures and slow devices map to failed and timed_out', async () => {
    const { t, run, deps } = await deviceLayer();
    const flaky = addDevice(deps, {
      profile: 'light',
      adapterConfig: { profile: 'light', latencyMs: 0, failureRate: 1 },
    });
    const slow = addDevice(deps, {
      profile: 'light',
      adapterConfig: { profile: 'light', latencyMs: 6000 },
    });
    await settle();
    const a = await run({
      method: 'POST',
      url: `/api/v1/devices/${flaky.id}/commands`,
      payload: { type: 'set', capability: 'power', value: true },
    });
    expect(a.json()).toMatchObject({ status: 'failed', error: { code: 'ADAPTER_ERROR' } });
    const b = await run(
      {
        method: 'POST',
        url: `/api/v1/devices/${slow.id}/commands`,
        payload: { type: 'set', capability: 'power', value: true },
      },
      100,
    );
    expect(b.statusCode).toBe(200);
    expect(b.json()).toMatchObject({ status: 'timed_out', error: { code: 'ADAPTER_TIMEOUT' } });
    expect(deps.repos.states.get(slow.id)!.desired).toEqual({});
    await t.close();
  });

  it('[FR-SIM-04] [NFR-REL-04] thermostat drift arrives as versioned state; reported and desired stay apart', async () => {
    const { t, run, deps, clock } = await deviceLayer();
    const d = addDevice(deps, {
      profile: 'thermostat',
      adapterConfig: { profile: 'thermostat', latencyMs: 0, tickMs: 1000 },
      initialState: { target_c: 20, current_c: 20, mode: 'heat' },
    });
    await settle();
    const res = await run({
      method: 'POST',
      url: `/api/v1/devices/${d.id}/commands`,
      payload: { type: 'set', capability: 'target_c', value: 22 },
    });
    expect(res.json().status).toBe('succeeded');
    const v = deps.repos.states.get(d.id)!.version;
    clock.advance(4000);
    const st = deps.repos.states.get(d.id)!;
    expect(st.reported).toMatchObject({ target_c: 22, current_c: 22 });
    expect(st.version).toBe(v + 4);
    const read = await run({
      method: 'POST',
      url: `/api/v1/devices/${d.id}/commands`,
      payload: { type: 'set', capability: 'current_c', value: 30 },
    });
    expect(read.statusCode).toBe(422);
    expect(read.json().error.code).toBe('CAPABILITY_READ_ONLY');
    await t.close();
  });
});
