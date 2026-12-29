import { describe, expect, it } from 'vitest';
import {
  SimulatorProfileList,
  type AdapterConfig,
  type Capability,
  type ConnectionStatus,
  type Device,
  type StateMap,
} from '@nexus/contracts';
import type { AdapterContext, CommandResult } from '../../../src/core/adapter.js';
import { checkCapabilityValue } from '../../../src/core/capabilities.js';
import { FakeClock } from '../../../src/core/clock.js';
import { silentLogger } from '../../../src/core/logger.js';
import { seededRng } from '../../../src/core/rng.js';
import {
  SIMULATOR_PROFILES,
  createSimulatorAdapter,
  findProfile,
  isSimulatorAdapter,
} from '../../../src/adapters/simulator/index.js';

const flush = () => new Promise((r) => setImmediate(r));

function harness(seed = 42) {
  const clock = new FakeClock('2026-12-23T10:00:00.000Z');
  const states: { deviceId: string; patch: StateMap }[] = [];
  const statuses: { deviceId: string; status: ConnectionStatus }[] = [];
  const failures: string[] = [];
  const ctx: AdapterContext = {
    reportState: (deviceId, patch) => states.push({ deviceId, patch }),
    reportStatus: (deviceId, status) => statuses.push({ deviceId, status }),
    reportFailure: (_d, m) => failures.push(m),
    log: silentLogger,
    clock,
    rng: seededRng(seed),
  };
  return { clock, ctx, states, statuses, failures, sim: createSimulatorAdapter(ctx) };
}

let n = 0;
function device(profile: string, cfg: AdapterConfig = {}, reported?: StateMap): Device {
  const p = findProfile(profile)!;
  const id = `dev_${String(++n).padStart(26, '0')}`;
  return {
    id,
    name: p.defaultName,
    type: p.type,
    status: 'unknown',
    connection: 'simulator',
    capabilities: p.capabilities,
    metadata: {},
    adapterConfig: { ...p.defaultConfig, ...cfg },
    groupIds: [],
    rev: 1,
    createdAt: '2026-12-23T10:00:00.000Z',
    updatedAt: '2026-12-23T10:00:00.000Z',
    ...(reported
      ? {
          state: {
            deviceId: id,
            version: 0,
            reported,
            desired: {},
            updatedAt: '2026-12-23T10:00:00.000Z',
          },
        }
      : {}),
  };
}

describe('simulator profiles', () => {
  it('[FR-SIM-01] [FR-SIM-02] five profiles that satisfy the contract schema', () => {
    expect(() => SimulatorProfileList.parse({ items: SIMULATOR_PROFILES })).not.toThrow();
    expect(SIMULATOR_PROFILES.map((p) => p.profile)).toEqual([
      'light',
      'plug',
      'thermostat',
      'sensor',
      'speaker',
    ]);
  });

  it('[FR-SIM-02] default state is valid for every capability, and default config is complete', () => {
    for (const p of SIMULATOR_PROFILES) {
      expect(Object.keys(p.defaultState).sort()).toEqual(p.capabilities.map((c) => c.name).sort());
      for (const cap of p.capabilities)
        expect(checkCapabilityValue(cap, p.defaultState[cap.name]!)).toEqual({ ok: true });
      expect(p.defaultConfig).toEqual({
        profile: p.profile,
        latencyMs: 50,
        failureRate: 0,
        tickMs: 5000,
      });
    }
  });

  it('[FR-SIM-02] capability shapes match the plan', () => {
    const caps = (p: string) =>
      Object.fromEntries(findProfile(p)!.capabilities.map((c) => [c.name, c]));
    expect(caps('light').brightness).toMatchObject({
      type: 'integer',
      min: 0,
      max: 100,
      step: 1,
      unit: '%',
    });
    expect(caps('light').color_temp).toMatchObject({
      type: 'integer',
      min: 2700,
      max: 6500,
      unit: 'K',
    });
    expect(caps('plug').power_w).toMatchObject({ type: 'number', writable: false, max: 3680 });
    expect(caps('thermostat').target_c).toMatchObject({
      min: 5,
      max: 30,
      step: 0.5,
      writable: true,
    });
    expect(caps('thermostat').current_c).toMatchObject({ min: -10, max: 40, writable: false });
    expect(caps('thermostat').mode).toMatchObject({ type: 'enum', values: ['off', 'heat', 'eco'] });
    expect(caps('sensor').humidity_pct).toMatchObject({ type: 'integer', writable: false });
    expect(caps('speaker').muted).toMatchObject({ type: 'boolean', writable: true });
    expect(findProfile('nope')).toBeUndefined();
    expect(findProfile(3)).toBeUndefined();
  });
});

describe('simulator adapter', () => {
  it('[FR-SIM-03] answers a set after the configured latency with the new value', async () => {
    const { sim, clock } = harness();
    expect(isSimulatorAdapter(sim)).toBe(true);
    const d = device('light', { latencyMs: 200 });
    await sim.connect();
    expect(await sim.attach(d)).toBe('online');
    let result: CommandResult | undefined;
    void sim
      .executeCommand(d.id, { capability: 'brightness', value: 40 })
      .then((r) => (result = r));
    clock.advance(199);
    await flush();
    expect(result).toBeUndefined();
    clock.advance(1);
    await flush();
    expect(result).toEqual({ ok: true, reported: { brightness: 40 } });
    expect(await sim.getState(d.id)).toMatchObject({ brightness: 40, power: false });
  });

  it('[FR-SIM-03] latency 0 answers without a timer', async () => {
    const { sim, clock } = harness();
    const d = device('speaker', { latencyMs: 0, tickMs: 0 });
    await sim.attach(d);
    const r = await sim.executeCommand(d.id, { capability: 'volume', value: 55 });
    expect(r).toEqual({ ok: true, reported: { volume: 55 } });
    expect(clock.pendingTimers()).toBe(0);
  });

  it('[FR-SIM-03] attach starts from the stored reported state over profile defaults', async () => {
    const { sim } = harness();
    const d = device('light', {}, { brightness: 12 });
    await sim.attach(d);
    expect(await sim.getState(d.id)).toEqual({ power: false, brightness: 12, color_temp: 3000 });
    expect(await sim.getCapabilities(d.id)).toEqual(d.capabilities);
  });

  it("[FR-SIM-03] a plug's power_w follows power", async () => {
    const { sim } = harness();
    const d = device('plug', { latencyMs: 0 });
    await sim.attach(d);
    const on = await sim.executeCommand(d.id, { capability: 'power', value: true });
    expect(on.ok).toBe(true);
    const w = on.ok ? on.reported.power_w : undefined;
    expect(typeof w).toBe('number');
    expect(w as number).toBeGreaterThan(58);
    expect(w as number).toBeLessThan(62);
    const off = await sim.executeCommand(d.id, { capability: 'power', value: false });
    expect(off).toEqual({ ok: true, reported: { power: false, power_w: 0 } });
  });

  it('[FR-SIM-03] rejects unknown and read-only capabilities without changing state', async () => {
    const { sim } = harness();
    const d = device('plug', { latencyMs: 0 });
    await sim.attach(d);
    expect(await sim.executeCommand(d.id, { capability: 'nope', value: 1 })).toMatchObject({
      ok: false,
      code: 'CAPABILITY_UNSUPPORTED',
    });
    expect(await sim.executeCommand(d.id, { capability: 'power_w', value: 1 })).toMatchObject({
      ok: false,
      code: 'CAPABILITY_UNSUPPORTED',
    });
    expect(await sim.getState(d.id)).toEqual({ power: false, power_w: 0 });
  });

  it('[FR-SIM-03] failureRate 1 fails every command with ADAPTER_ERROR', async () => {
    const { sim, clock } = harness();
    const d = device('light', { failureRate: 1 });
    await sim.attach(d);
    const p = sim.executeCommand(d.id, { capability: 'power', value: true });
    clock.advance(50);
    expect(await p).toMatchObject({ ok: false, code: 'ADAPTER_ERROR' });
    expect((await sim.getState(d.id)).power).toBe(false);
  });

  it('[FR-SIM-05] offline devices answer DEVICE_OFFLINE; setOnline reports the status', async () => {
    const { sim, statuses, clock } = harness();
    const d = device('light', { online: false });
    expect(await sim.attach(d)).toBe('offline');
    expect(await sim.executeCommand(d.id, { capability: 'power', value: true })).toMatchObject({
      ok: false,
      code: 'DEVICE_OFFLINE',
    });
    expect(sim.setOnline(d.id, true)).toBe(true);
    expect(statuses).toEqual([{ deviceId: d.id, status: 'online' }]);
    const p = sim.executeCommand(d.id, { capability: 'power', value: true });
    // goes offline while the command is in flight → still DEVICE_OFFLINE
    sim.setOnline(d.id, false);
    clock.advance(50);
    expect(await p).toMatchObject({ ok: false, code: 'DEVICE_OFFLINE' });
    expect(statuses.at(-1)).toEqual({ deviceId: d.id, status: 'offline' });
    expect(sim.setOnline('dev_unknown', true)).toBe(false);
  });

  it('[FR-SIM-04] thermostat current_c moves 0.5 per tick toward target_c and stops there', async () => {
    const { sim, clock, states } = harness();
    const d = device('thermostat', {}, { target_c: 21, current_c: 19.5, mode: 'heat' });
    await sim.attach(d);
    clock.advance(5000 * 5);
    expect(states.map((s) => s.patch.current_c)).toEqual([20, 20.5, 21]);
    expect(states.every((s) => s.deviceId === d.id)).toBe(true);
    // cooling down after a lower target
    const p = sim.executeCommand(d.id, { capability: 'target_c', value: 20 });
    clock.advance(50);
    expect(await p).toEqual({ ok: true, reported: { target_c: 20 } });
    clock.advance(5000 * 3);
    expect(states.map((s) => s.patch.current_c)).toEqual([20, 20.5, 21, 20.5, 20]);
  });

  it('[FR-SIM-04] thermostat with mode off does not drift; offline devices do not report', async () => {
    const { sim, clock, states } = harness();
    const off = device('thermostat', {}, { target_c: 25, current_c: 19, mode: 'off' });
    const offline = device('thermostat', { online: false });
    await sim.attach(off);
    await sim.attach(offline);
    clock.advance(5000 * 4);
    expect(states).toEqual([]);
  });

  it('[FR-SIM-04] sensor random walk is deterministic for a seed and stays in bounds', async () => {
    const run = async (seed: number) => {
      const { sim, clock, states } = harness(seed);
      const d = device('sensor', { tickMs: 1000 }, { temperature_c: 84.9, humidity_pct: 1 });
      await sim.attach(d);
      clock.advance(1000 * 50);
      return states.map((s) => s.patch);
    };
    const a = await run(7);
    const b = await run(7);
    const c = await run(8);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.length).toBeGreaterThan(10);
    const caps = findProfile('sensor')!.capabilities;
    for (const patch of a)
      for (const [k, v] of Object.entries(patch))
        expect(
          checkCapabilityValue(
            caps.find((x) => x.name === k)!,
            v,
          ),
        ).toEqual({ ok: true });
  });

  it('[FR-SIM-04] plug power_w jitters only while on', async () => {
    const { sim, clock, states } = harness();
    const d = device('plug', { latencyMs: 0, loadW: 1000 });
    await sim.attach(d);
    clock.advance(5000 * 3);
    expect(states).toEqual([]);
    await sim.executeCommand(d.id, { capability: 'power', value: true });
    clock.advance(5000 * 3);
    expect(states.length).toBeGreaterThan(0);
    for (const s of states) {
      expect(s.patch.power_w as number).toBeGreaterThanOrEqual(980);
      expect(s.patch.power_w as number).toBeLessThanOrEqual(1020);
    }
  });

  it('[FR-SIM-02] devices without a known profile store writable values and keep read-only ones', async () => {
    const { sim, clock, states } = harness();
    const caps: Capability[] = [
      { name: 'label', type: 'string', maxLength: 20, writable: true },
      { name: 'reading', type: 'number', min: 0, max: 10, writable: false },
    ];
    const d: Device = {
      ...device('light', { profile: 'custom' }, { reading: 3 }),
      capabilities: caps,
    };
    await sim.attach(d);
    const p = sim.executeCommand(d.id, { capability: 'label', value: 'hello' });
    clock.advance(50);
    expect(await p).toEqual({ ok: true, reported: { label: 'hello' } });
    clock.advance(60_000);
    expect(states).toEqual([]);
    expect(await sim.getState(d.id)).toEqual({ label: 'hello', reading: 3 });
  });

  it('[FR-SIM-06] detach and disconnect cancel every timer and settle in-flight commands', async () => {
    const { sim, clock } = harness();
    const t = device('thermostat');
    const s = device('sensor');
    const l = device('light', { latencyMs: 1000 });
    await sim.attach(t);
    await sim.attach(s);
    await sim.attach(l);
    const inflight = sim.executeCommand(l.id, { capability: 'power', value: true });
    expect(clock.pendingTimers()).toBe(3);
    await sim.detach(l.id);
    expect(await inflight).toMatchObject({ ok: false, code: 'ADAPTER_ERROR' });
    expect(clock.pendingTimers()).toBe(2);
    await sim.detach(l.id); // idempotent
    await sim.disconnect();
    expect(clock.pendingTimers()).toBe(0);
    expect(sim.has(t.id)).toBe(false);
    expect(await sim.executeCommand(t.id, { capability: 'mode', value: 'eco' })).toMatchObject({
      ok: false,
      code: 'ADAPTER_ERROR',
    });
    await expect(sim.getState(t.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(sim.getCapabilities(t.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('[FR-SIM-06] re-attaching a device replaces its timers', async () => {
    const { sim, clock } = harness();
    const t = device('thermostat');
    await sim.attach(t);
    await sim.attach(t);
    expect(clock.pendingTimers()).toBe(1);
    await sim.detach(t.id);
    expect(clock.pendingTimers()).toBe(0);
  });
});
