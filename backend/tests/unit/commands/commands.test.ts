import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CommandPage, CommandRecord, ErrorResponse, type StateMap } from '@nexus/contracts';
import type { CommandResult, DeviceCommand } from '../../../src/core/adapter.js';
import type { DomainEvent } from '../../../src/core/bus.js';
import { createCommandsModule } from '../../../src/modules/commands/index.js';
import { createStateModule } from '../../../src/modules/state/index.js';
import { loadConfig } from '../../../src/server/config.js';
import { buildTestApp, makeDeps } from '../../helpers/test-app.js';
import { addDevice, settle } from '../protocol/fixtures.js';

interface Call {
  deviceId: string;
  cmd: DeviceCommand;
  resolve: (r: CommandResult) => void;
  reject: (e: unknown) => void;
}

/** A fake protocol: `auto` answers at once via `behaviour`; `manual` holds calls until resolved. */
function fakeProtocol() {
  const calls: Call[] = [];
  const f = {
    calls,
    mode: 'auto' as 'auto' | 'manual',
    behaviour: (_deviceId: string, cmd: DeviceCommand): CommandResult => ({
      ok: true,
      reported: { [cmd.capability]: cmd.value },
    }),
    dispatch(deviceId: string, cmd: DeviceCommand): Promise<CommandResult> {
      return new Promise((resolve, reject) => {
        calls.push({ deviceId, cmd, resolve, reject });
        if (f.mode === 'auto') resolve(f.behaviour(deviceId, cmd));
      });
    },
    /** Calls still waiting for an answer. */
    open: () => calls.filter((c) => !(c as { done?: boolean }).done),
    answer(i: number, r?: CommandResult) {
      const c = calls[i]!;
      (c as { done?: boolean }).done = true;
      c.resolve(r ?? { ok: true, reported: { [c.cmd.capability]: c.cmd.value } });
    },
  };
  return f;
}

async function setup(configOverrides: Partial<ReturnType<typeof loadConfig>> = {}) {
  const protocol = fakeProtocol();
  const config = { ...loadConfig({ NEXUS_DATA_DIR: '/nonexistent' }), ...configOverrides };
  const t = await buildTestApp(
    (deps) => {
      const state = createStateModule(deps);
      const commands = createCommandsModule(deps, { state, protocol });
      return {
        ...commands,
        routes: async (scope) => {
          await state.routes!(scope);
          await commands.routes!(scope);
        },
      };
    },
    { config },
  );
  const post = (deviceId: string, payload: object) =>
    t.inject({ method: 'POST', url: `/api/v1/devices/${deviceId}/commands`, payload });
  return { t, protocol, post, clock: t.deps.clock, deps: t.deps };
}

const typesSince = (events: DomainEvent[], n: number) => events.slice(n).map((e) => e.type);

describe('command manager: lifecycle', () => {
  it('[FR-CMD-01] [FR-CMD-04] [FR-CMD-06] happy path: 200 succeeded, versions and events in order', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    const n = t.events.length;
    const res = await post(d.id, { type: 'set', capability: 'brightness', value: 40 });
    expect(res.statusCode).toBe(200);
    const rec = CommandRecord.parse(res.json());
    expect(rec).toMatchObject({
      deviceId: d.id,
      status: 'succeeded',
      resultVersion: 2,
      request: { type: 'set', capability: 'brightness', value: 40 },
    });
    expect(rec.completedAt).toBeDefined();
    expect(protocol.calls.map((c) => c.cmd)).toEqual([
      { capability: 'brightness', value: 40, id: rec.id },
    ]);
    expect(typesSince(t.events, n)).toEqual(['device.state', 'device.state', 'command.completed']);
    expect(t.events[n]).toMatchObject({ state: { version: 1, desired: { brightness: 40 } } });
    expect(t.events[n + 1]).toMatchObject({
      changed: ['brightness'],
      state: { version: 2, desired: {}, reported: { brightness: 40 } },
    });
    expect(t.events[n + 2]).toMatchObject({ command: { id: rec.id, status: 'succeeded' } });
    const st = await t.inject({ method: 'GET', url: `/api/v1/devices/${d.id}/state` });
    expect(st.json()).toMatchObject({ version: 2, reported: { brightness: 40 }, desired: {} });
    const got = await t.inject({ method: 'GET', url: `/api/v1/commands/${rec.id}` });
    expect(got.json()).toEqual(rec);
    await t.close();
  });

  it('[FR-CMD-01] toggle resolves to set with the negated reported value', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false); // power false
    const a = await post(d.id, { type: 'toggle', capability: 'power' });
    expect(a.json()).toMatchObject({
      status: 'succeeded',
      request: { type: 'toggle', capability: 'power' },
    });
    const b = await post(d.id, { type: 'toggle', capability: 'power' });
    expect(b.json().status).toBe('succeeded');
    expect(protocol.calls.map((c) => c.cmd.value)).toEqual([true, false]);
    expect(deps.repos.states.get(d.id)!.reported.power).toBe(false);
    await t.close();
  });

  it('[FR-CMD-02] [FR-CMD-03] [FR-CMD-07] every rejection code: 422, persisted as rejected, no dispatch', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'plug' }, false);
    const th = addDevice(deps, { profile: 'thermostat' }, false);
    const cases: [string, object, string][] = [
      [d.id, { type: 'set', capability: 'nope', value: 1 }, 'CAPABILITY_UNSUPPORTED'],
      [th.id, { type: 'toggle', capability: 'mode' }, 'CAPABILITY_UNSUPPORTED'],
      [d.id, { type: 'set', capability: 'power_w', value: 5 }, 'CAPABILITY_READ_ONLY'],
      [d.id, { type: 'toggle', capability: 'power_w' }, 'CAPABILITY_UNSUPPORTED'],
      [th.id, { type: 'set', capability: 'target_c', value: 31 }, 'VALUE_OUT_OF_RANGE'],
      [th.id, { type: 'set', capability: 'target_c', value: 20.25 }, 'VALUE_OUT_OF_RANGE'],
      [th.id, { type: 'set', capability: 'mode', value: 'cool' }, 'VALUE_OUT_OF_RANGE'],
      [d.id, { type: 'set', capability: 'power', value: 'yes' }, 'VALUE_OUT_OF_RANGE'],
    ];
    for (const [id, body, code] of cases) {
      const n = t.events.length;
      const res = await post(id, body);
      expect(res.statusCode, `${JSON.stringify(body)}`).toBe(422);
      const err = ErrorResponse.parse(res.json()).error;
      expect(err.code).toBe(code);
      const commandId = err.details?.commandId as string;
      expect(commandId).toMatch(/^cmd_/);
      const stored = deps.repos.commands.get(commandId)!;
      expect(stored).toMatchObject({ status: 'rejected', error: { code }, request: body });
      expect(t.events.slice(n)).toEqual([
        expect.objectContaining({ type: 'command.completed', command: stored }),
      ]);
    }
    expect(protocol.calls).toEqual([]);
    expect(deps.repos.states.get(d.id)!.version).toBe(0);
    expect(deps.repos.states.get(th.id)!.version).toBe(0);
    await t.close();
  });

  it('[FR-CMD-03] unknown device → 404 and nothing persisted; invalid body → 400', async () => {
    const { t, post, deps } = await setup();
    const res = await post('dev_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ', {
      type: 'set',
      capability: 'power',
      value: true,
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect(
      deps.repos.commands.listByDevice('dev_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ', { limit: 10 }).items,
    ).toEqual([]);
    const d = addDevice(deps, { profile: 'light' }, false);
    const bad = await post(d.id, { type: 'set', capability: 'power' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_FAILED');
    await t.close();
  });

  it('[FR-CMD-07] offline device → failed DEVICE_OFFLINE without dispatch; desired cleared', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light', status: 'offline' }, false);
    const n = t.events.length;
    const res = await post(d.id, { type: 'set', capability: 'power', value: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'failed', error: { code: 'DEVICE_OFFLINE' } });
    expect(res.json().resultVersion).toBeUndefined();
    expect(protocol.calls).toEqual([]);
    expect(deps.repos.states.get(d.id)).toMatchObject({
      version: 2,
      desired: {},
      reported: { power: false },
    });
    expect(typesSince(t.events, n)).toEqual(['device.state', 'device.state', 'command.completed']);
    await t.close();
  });

  it('[FR-CMD-07] adapter timeout → timed_out ADAPTER_TIMEOUT after commandTimeoutMs', async () => {
    const { t, protocol, post, deps, clock } = await setup();
    protocol.mode = 'manual';
    const d = addDevice(deps, { profile: 'light' }, false);
    const p = post(d.id, { type: 'set', capability: 'brightness', value: 5 });
    await settle();
    expect(protocol.calls).toHaveLength(1);
    clock.advance(4999);
    await settle();
    expect(deps.repos.states.get(d.id)!.desired).toEqual({ brightness: 5 });
    clock.advance(1);
    const res = await p;
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'timed_out', error: { code: 'ADAPTER_TIMEOUT' } });
    expect(deps.repos.states.get(d.id)).toMatchObject({
      desired: {},
      reported: { brightness: 80 },
    });
    // a late answer is ignored
    protocol.answer(0);
    await settle();
    expect(deps.repos.commands.get(res.json().id)!.status).toBe('timed_out');
    expect(deps.repos.states.get(d.id)!.reported.brightness).toBe(80);
    expect(clock.pendingTimers()).toBe(0);
    await t.close();
  });

  it('[FR-CMD-07] adapter failures → failed with the adapter code; a throwing dispatch → ADAPTER_ERROR', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    protocol.behaviour = () => ({ ok: false, code: 'ADAPTER_ERROR', message: 'Simulated failure' });
    const a = await post(d.id, { type: 'set', capability: 'power', value: true });
    expect(a.json()).toMatchObject({
      status: 'failed',
      error: { code: 'ADAPTER_ERROR', message: 'Simulated failure' },
    });
    protocol.behaviour = () => ({ ok: false, code: 'DEVICE_OFFLINE', message: 'gone' });
    const b = await post(d.id, { type: 'set', capability: 'power', value: true });
    expect(b.json()).toMatchObject({ status: 'failed', error: { code: 'DEVICE_OFFLINE' } });
    protocol.behaviour = () => {
      throw new Error('kaput');
    };
    const c = await post(d.id, { type: 'set', capability: 'power', value: true });
    expect(c.json()).toMatchObject({
      status: 'failed',
      error: { code: 'ADAPTER_ERROR', message: 'kaput' },
    });
    expect(deps.repos.states.get(d.id)).toMatchObject({ desired: {}, reported: { power: false } });
    await t.close();
  });

  it('[FR-CMD-04] 202 with the pending record when the wait limit passes; result follows on the bus', async () => {
    const { t, protocol, post, deps, clock } = await setup({
      commandTimeoutMs: 20_000,
      commandWaitMs: 8000,
    });
    protocol.mode = 'manual';
    const d = addDevice(deps, { profile: 'light' }, false);
    const p = post(d.id, { type: 'set', capability: 'power', value: true });
    await settle();
    clock.advance(8000);
    const res = await p;
    expect(res.statusCode).toBe(202);
    const rec = CommandRecord.parse(res.json());
    expect(rec.status).toBe('pending');
    expect(rec.completedAt).toBeUndefined();
    protocol.answer(0);
    await settle();
    expect(t.events.at(-1)).toMatchObject({
      type: 'command.completed',
      command: { id: rec.id, status: 'succeeded' },
    });
    const got = await t.inject({ method: 'GET', url: `/api/v1/commands/${rec.id}` });
    expect(got.json()).toMatchObject({ status: 'succeeded', resultVersion: 2 });
    expect(clock.pendingTimers()).toBe(0);
    await t.close();
  });

  it('[FR-CMD-05] restart recovery: start() fails commands left pending', async () => {
    const deps = makeDeps();
    const d = addDevice(deps, { profile: 'light' }, false);
    deps.repos.commands.create({
      id: deps.ids.next('command'),
      deviceId: d.id,
      request: { type: 'set', capability: 'power', value: true },
      status: 'pending',
      createdAt: deps.clock.nowIso(),
    });
    // the crash left the commanded value in desired
    deps.repos.states.apply(d.id, { desired: { power: true } }, deps.clock.nowIso());
    expect(deps.repos.states.get(d.id)!.desired).toEqual({ power: true });
    const t = await buildTestApp(
      (dd) => createCommandsModule(dd, { state: createStateModule(dd), protocol: fakeProtocol() }),
      { repos: deps.repos },
    );
    const [rec] = deps.repos.commands.listByDevice(d.id, { limit: 10 }).items;
    expect(rec).toMatchObject({
      status: 'failed',
      error: { code: 'INTERNAL', message: 'server restarted' },
    });
    expect(rec!.completedAt).toBeDefined();
    // TST-001-F1: desired is cleared; TST-001-F2: the failure is published like any other
    expect(deps.repos.states.get(d.id)!.desired).toEqual({});
    expect(t.events).toContainEqual(
      expect.objectContaining({
        type: 'command.completed',
        command: expect.objectContaining({ id: rec!.id, status: 'failed' }),
      }),
    );
    await t.close();
  });

  it('[FR-CMD-07] a command whose device was removed while queued fails', async () => {
    const { t, protocol, deps } = await setup();
    protocol.mode = 'manual';
    const d = addDevice(deps, { profile: 'light' }, false);
    const first = t.module.submit(d.id, { type: 'set', capability: 'power', value: true });
    const second = t.module.submit(d.id, { type: 'set', capability: 'brightness', value: 3 });
    await settle();
    deps.repos.devices.delete(d.id);
    protocol.answer(0);
    expect((await first.done).status).toBe('succeeded');
    expect(await second.done).toMatchObject({ status: 'failed', error: { code: 'ADAPTER_ERROR' } });
    await t.close();
  });

  it('[FR-CMD-07] an unexpected error inside execution is recorded as INTERNAL', async () => {
    const deps = makeDeps();
    const real = createStateModule(deps);
    const state = {
      ...real,
      apply: () => {
        throw new Error('disk full');
      },
    };
    const commands = createCommandsModule(deps, { state, protocol: fakeProtocol() });
    const d = addDevice(deps, { profile: 'light' }, false);
    const { done } = commands.submit(d.id, { type: 'set', capability: 'power', value: true });
    expect(await done).toMatchObject({
      status: 'failed',
      error: { code: 'INTERNAL', message: 'disk full' },
    });
    expect(deps.repos.states.get(d.id)!.desired).toEqual({});
  });
});

describe('command manager: queueing', () => {
  it('[FR-CMD-05] five rapid commands on one device run one at a time, in order', async () => {
    const { t, protocol, deps } = await setup();
    protocol.mode = 'manual';
    const d = addDevice(deps, { profile: 'light' }, false);
    const subs = [10, 20, 30, 40, 50].map((v) =>
      t.module.submit(d.id, { type: 'set', capability: 'brightness', value: v }),
    );
    for (let i = 0; i < 5; i++) {
      await settle();
      expect(protocol.open()).toHaveLength(1);
      expect(protocol.calls).toHaveLength(i + 1);
      expect(protocol.calls[i]!.cmd.value).toBe((i + 1) * 10);
      // the latest queued value stays desired until its own command finishes
      expect(deps.repos.states.get(d.id)!.desired).toEqual({ brightness: 50 });
      protocol.answer(i);
    }
    const done = await Promise.all(subs.map((s) => s.done));
    expect(done.map((r) => r.status)).toEqual(Array(5).fill('succeeded'));
    const versions = done.map((r) => r.resultVersion!);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    const completed = t.events.filter((e) => e.type === 'command.completed');
    expect(completed.map((e) => (e as { command: { id: string } }).command.id)).toEqual(
      subs.map((s) => s.accepted.id),
    );
    expect(deps.repos.states.get(d.id)).toMatchObject({
      desired: {},
      reported: { brightness: 50 },
    });
    await t.module.idle();
    await t.close();
  });

  it('[FR-CMD-05] different devices run concurrently', async () => {
    const { t, protocol, deps } = await setup();
    protocol.mode = 'manual';
    const a = addDevice(deps, { profile: 'light' }, false);
    const b = addDevice(deps, { profile: 'light' }, false);
    const sa = t.module.submit(a.id, { type: 'set', capability: 'power', value: true });
    const sb = t.module.submit(b.id, { type: 'set', capability: 'power', value: true });
    await settle();
    expect(protocol.open().map((c) => c.deviceId)).toEqual([a.id, b.id]);
    protocol.answer(1);
    expect((await sb.done).status).toBe('succeeded');
    protocol.answer(0);
    expect((await sa.done).status).toBe('succeeded');
    await t.close();
  });

  it('[NFR-REL-04] [FR-RT-05] property: final reported = last succeeded value; versions strictly increase', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            value: fc.integer({ min: 0, max: 100 }),
            outcome: fc.constantFrom('ok', 'ok', 'fail', 'offline-answer'),
            toggle: fc.boolean(),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        async (ops) => {
          const deps = makeDeps();
          const protocol = fakeProtocol();
          // the i-th dispatch belongs to the i-th command (all are valid and the device is online)
          protocol.behaviour = (_id, cmd) => {
            const o = ops[protocol.calls.length - 1]!.outcome;
            return o === 'ok'
              ? { ok: true, reported: { [cmd.capability]: cmd.value } }
              : { ok: false, code: o === 'fail' ? 'ADAPTER_ERROR' : 'DEVICE_OFFLINE', message: o };
          };
          const versions: number[] = [];
          deps.bus.subscribe((e) => {
            if (e.type === 'device.state') versions.push(e.state.version);
            if (e.type === 'device.status') versions.push(e.version);
          });
          const commands = createCommandsModule(deps, { state: createStateModule(deps), protocol });
          const d = addDevice(deps, { profile: 'light' }, false);
          const initial: StateMap = { ...deps.repos.states.get(d.id)!.reported };
          const subs = ops.map((op) =>
            commands.submit(
              d.id,
              op.toggle
                ? { type: 'toggle', capability: 'power' }
                : { type: 'set', capability: 'brightness', value: op.value },
            ),
          );
          const done = await Promise.all(subs.map((s) => s.done));
          expect(protocol.calls).toHaveLength(ops.length);
          const expected: StateMap = { ...initial };
          done.forEach((r, i) => {
            if (r.status === 'succeeded') {
              const { capability, value } = protocol.calls[i]!.cmd;
              expected[capability] = value;
            }
          });
          const st = deps.repos.states.get(d.id)!;
          expect(st.reported).toEqual(expected);
          expect(st.desired).toEqual({});
          for (let i = 1; i < versions.length; i++)
            expect(versions[i]!).toBeGreaterThan(versions[i - 1]!);
          const resultVersions = done.flatMap((r) =>
            r.resultVersion !== undefined ? [r.resultVersion] : [],
          );
          // a success that changes nothing is a noop and keeps the version (never goes back)
          for (let i = 1; i < resultVersions.length; i++)
            expect(resultVersions[i]!).toBeGreaterThanOrEqual(resultVersions[i - 1]!);
          expect(st.version).toBe(versions.at(-1) ?? 0);
        },
      ),
      { numRuns: 60, seed: 20261223 },
    );
  });
});

describe('command manager: history routes', () => {
  it('[FR-CMD-05] GET /devices/:id/commands pages newest-first with a cursor', async () => {
    const { t, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    const ids: string[] = [];
    for (const v of [1, 2, 3])
      ids.push((await post(d.id, { type: 'set', capability: 'brightness', value: v })).json().id);
    const p1 = await t.inject({ method: 'GET', url: `/api/v1/devices/${d.id}/commands?limit=2` });
    expect(p1.statusCode).toBe(200);
    const page1 = CommandPage.parse(p1.json());
    expect(page1.items.map((c) => c.id)).toEqual([ids[2], ids[1]]);
    expect(page1.nextCursor).toBe(ids[1]);
    const p2 = await t.inject({
      method: 'GET',
      url: `/api/v1/devices/${d.id}/commands?limit=2&before=${page1.nextCursor}`,
    });
    const page2 = CommandPage.parse(p2.json());
    expect(page2.items.map((c) => c.id)).toEqual([ids[0]]);
    expect(page2.nextCursor).toBeUndefined();
    // history survives deleting the device
    deps.repos.devices.delete(d.id);
    const after = await t.inject({ method: 'GET', url: `/api/v1/devices/${d.id}/commands` });
    expect(after.statusCode).toBe(200);
    expect(after.json().items).toHaveLength(3);
    await t.close();
  });

  it('[FR-CMD-05] 404 for an unknown device without history and for an unknown command', async () => {
    const { t, deps } = await setup();
    const none = await t.inject({
      method: 'GET',
      url: '/api/v1/devices/dev_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ/commands',
    });
    expect(none.statusCode).toBe(404);
    const d = addDevice(deps, { profile: 'light' }, false);
    const empty = await t.inject({ method: 'GET', url: `/api/v1/devices/${d.id}/commands` });
    expect(empty.json()).toEqual({ items: [] });
    const cmd = await t.inject({
      method: 'GET',
      url: '/api/v1/commands/cmd_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ',
    });
    expect(cmd.statusCode).toBe(404);
    expect(cmd.json().error.code).toBe('NOT_FOUND');
    await t.close();
  });
});

describe('command manager: idempotency (CCR-REV-001)', () => {
  const KEY = 'k_retry_00000001';

  it('[CCR-REV-001] a retried toggle with the same key runs once and returns the same record', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false); // power false
    const body = { type: 'toggle', capability: 'power', idempotencyKey: KEY };
    const a = await post(d.id, body);
    const b = await post(d.id, body);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    const ra = CommandRecord.parse(a.json());
    expect(ra).toMatchObject({
      status: 'succeeded',
      idempotencyKey: KEY,
      request: { type: 'toggle', capability: 'power' },
    });
    expect(ra.request).not.toHaveProperty('idempotencyKey');
    expect(b.json()).toEqual(a.json());
    expect(protocol.calls).toHaveLength(1);
    expect(deps.repos.states.get(d.id)!.reported.power).toBe(true); // flipped once, not twice
    expect(deps.repos.commands.listByDevice(d.id, { limit: 10 }).items).toHaveLength(1);
    await t.close();
  });

  it('[CCR-REV-001] a retry while the first attempt is in flight waits on the same command', async () => {
    const { t, protocol, post, deps, clock } = await setup();
    protocol.mode = 'manual';
    const d = addDevice(deps, { profile: 'light' }, false);
    const body = { type: 'set', capability: 'brightness', value: 33, idempotencyKey: KEY };
    const p1 = post(d.id, body);
    await settle();
    const p2 = post(d.id, body);
    await settle();
    expect(protocol.calls).toHaveLength(1);
    protocol.answer(0);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toEqual(r1.json());
    expect(r1.json()).toMatchObject({ status: 'succeeded', idempotencyKey: KEY });
    expect(clock.pendingTimers()).toBe(0);
    await t.close();
  });

  it('[CCR-REV-001] a retry after the wait limit returns 202 for the same pending command', async () => {
    // wait limit below the adapter timeout, so the first answer is 202 while the command still runs
    const { t, protocol, post, deps, clock } = await setup({ commandWaitMs: 1000 });
    protocol.mode = 'manual';
    const d = addDevice(deps, { profile: 'light' }, false);
    const body = { type: 'set', capability: 'power', value: true, idempotencyKey: KEY };
    const p1 = post(d.id, body);
    await settle();
    clock.advance(1000);
    const r1 = await p1;
    expect(r1.statusCode).toBe(202);
    const p2 = post(d.id, body);
    await settle();
    protocol.answer(0);
    const r2 = await p2;
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toMatchObject({ id: r1.json().id, status: 'succeeded' });
    expect(protocol.calls).toHaveLength(1);
    await t.close();
  });

  it('[CCR-REV-001] same key with a different payload → 409 CONFLICT naming the original', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    const a = await post(d.id, {
      type: 'set',
      capability: 'brightness',
      value: 10,
      idempotencyKey: KEY,
    });
    const b = await post(d.id, {
      type: 'set',
      capability: 'brightness',
      value: 11,
      idempotencyKey: KEY,
    });
    expect(b.statusCode).toBe(409);
    const err = ErrorResponse.parse(b.json());
    expect(err.error).toMatchObject({ code: 'CONFLICT', details: { commandId: a.json().id } });
    const c = await post(d.id, { type: 'toggle', capability: 'power', idempotencyKey: KEY });
    expect(c.statusCode).toBe(409);
    expect(protocol.calls).toHaveLength(1);
    await t.close();
  });

  it('[CCR-REV-001] a rejected command replays its 422 on retry, without a second record', async () => {
    const { t, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    const body = { type: 'set', capability: 'brightness', value: 999, idempotencyKey: KEY };
    const a = await post(d.id, body);
    const b = await post(d.id, body);
    expect(a.statusCode).toBe(422);
    expect(b.statusCode).toBe(422);
    const { requestId: _ra, ...ea } = a.json().error;
    const { requestId: _rb, ...eb } = b.json().error;
    expect(eb).toEqual(ea);
    expect(deps.repos.commands.listByDevice(d.id, { limit: 10 }).items).toHaveLength(1);
    await t.close();
  });

  it('[CCR-REV-001] keys are per device, and commands without a key never dedupe', async () => {
    const { t, protocol, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    const e = addDevice(deps, { profile: 'light' }, false);
    const body = { type: 'set', capability: 'power', value: true, idempotencyKey: KEY };
    expect((await post(d.id, body)).statusCode).toBe(200);
    expect((await post(e.id, body)).statusCode).toBe(200);
    await post(d.id, { type: 'set', capability: 'power', value: false });
    await post(d.id, { type: 'set', capability: 'power', value: false });
    expect(protocol.calls).toHaveLength(4);
    await t.close();
  });

  it('[CCR-REV-001] malformed key → 400', async () => {
    const { t, post, deps } = await setup();
    const d = addDevice(deps, { profile: 'light' }, false);
    const r = await post(d.id, { type: 'toggle', capability: 'power', idempotencyKey: 'x y' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('VALIDATION_FAILED');
    await t.close();
  });
});
