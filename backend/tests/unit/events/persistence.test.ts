/**
 * Event manager (BE-009): every mapped domain event is persisted with the payload keys documented in
 * src/modules/events/README.md; realtime-only and noise events are not.
 */
import { describe, expect, it } from 'vitest';
import { EventRecord, type CommandRecord } from '@nexus/contracts';
import { createEventsModule, type EventsModule } from '../../../src/modules/events/index.js';
import { buildTestApp, type TestApp } from '../../helpers/test-app.js';
import { addDevice } from '../protocol/fixtures.js';

async function setup(): Promise<TestApp<EventsModule>> {
  return buildTestApp((deps) => createEventsModule(deps));
}

const logged = (t: TestApp<EventsModule>) => {
  const items = t.deps.repos.events.list({ limit: 200 }).items;
  for (const e of items) EventRecord.parse(e);
  return items.reverse(); // oldest first, easier to read in assertions
};

const cmd = (deviceId: string, over: Partial<CommandRecord>): CommandRecord => ({
  id: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0001',
  deviceId,
  request: { type: 'set', capability: 'brightness', value: 40 },
  status: 'succeeded',
  createdAt: '2026-12-23T10:00:00.000Z',
  completedAt: '2026-12-23T10:00:00.100Z',
  ...over,
});

describe('events module: persistence', () => {
  it('[FR-LOG-01] device.created → device.registered {name, type, connection}', async () => {
    const t = await setup();
    const d = addDevice(t.deps, { profile: 'light', name: 'Desk' });
    const [e] = logged(t);
    expect(e).toMatchObject({
      type: 'device.registered',
      deviceId: d.id,
      payload: { name: 'Desk', type: 'light', connection: 'simulator' },
      timestamp: t.deps.clock.nowIso(),
    });
    expect(Object.keys(e!.payload).sort()).toEqual(['connection', 'name', 'type']);
    expect(e!.id).toMatch(/^evt_/);
    await t.close();
  });

  it('[FR-LOG-01] device.changed → device.updated {name, type, rev}; device.deleted → device.removed {name, type}', async () => {
    const t = await setup();
    const d = addDevice(t.deps, { profile: 'light', name: 'Desk' }, false);
    const at = t.deps.clock.nowIso();
    t.deps.bus.publish({ type: 'device.changed', device: { ...d, name: 'Desk 2', rev: 2 }, at });
    t.deps.bus.publish({ type: 'device.deleted', deviceId: d.id, device: d, at });
    expect(logged(t).map((e) => [e.type, e.deviceId, e.payload])).toEqual([
      ['device.updated', d.id, { name: 'Desk 2', type: 'light', rev: 2 }],
      ['device.removed', d.id, { name: 'Desk', type: 'light' }],
    ]);
    await t.close();
  });

  it('[FR-LOG-04] device.state → device.state_changed {changed, values, version} for writable changes only', async () => {
    const t = await setup();
    const light = addDevice(t.deps, { profile: 'light' }, false);
    const plug = addDevice(t.deps, { profile: 'plug' }, false);
    const sensor = addDevice(t.deps, { profile: 'sensor' }, false);
    const at = t.deps.clock.nowIso();
    const state = (
      deviceId: string,
      reported: Record<string, number | boolean>,
      version: number,
    ) => ({
      deviceId,
      version,
      reported,
      desired: {},
      updatedAt: at,
    });
    // a writable change on a light
    t.deps.bus.publish({
      type: 'device.state',
      state: state(light.id, { power: true, brightness: 70 }, 3),
      changed: ['power', 'brightness'],
      at,
    });
    // desired-only change: not logged
    t.deps.bus.publish({
      type: 'device.state',
      state: state(light.id, { power: true, brightness: 70 }, 4),
      changed: [],
      at,
    });
    // read-only telemetry drift (sensor): not logged
    t.deps.bus.publish({
      type: 'device.state',
      state: state(sensor.id, { temperature_c: 21.7, humidity_pct: 40 }, 5),
      changed: ['temperature_c', 'humidity_pct'],
      at,
    });
    // writable + read-only together (plug on → power_w): logged with every changed value
    t.deps.bus.publish({
      type: 'device.state',
      state: state(plug.id, { power: true, power_w: 12.5 }, 2),
      changed: ['power_w', 'power'],
      at,
    });
    // unknown device (deleted meanwhile): not logged
    t.deps.bus.publish({
      type: 'device.state',
      state: state('dev_00000000000000000000000ZZZ', { power: true }, 1),
      changed: ['power'],
      at,
    });
    const items = logged(t);
    expect(items.map((e) => [e.type, e.deviceId, e.payload])).toEqual([
      [
        'device.state_changed',
        light.id,
        { changed: ['brightness', 'power'], values: { brightness: 70, power: true }, version: 3 },
      ],
      [
        'device.state_changed',
        plug.id,
        { changed: ['power', 'power_w'], values: { power: true, power_w: 12.5 }, version: 2 },
      ],
    ]);
    await t.close();
  });

  it('[FR-LOG-03] device.status → device.status_changed {status, version}', async () => {
    const t = await setup();
    const d = addDevice(t.deps, {}, false);
    t.deps.bus.publish({
      type: 'device.status',
      deviceId: d.id,
      status: 'offline',
      version: 7,
      at: t.deps.clock.nowIso(),
    });
    expect(logged(t)[0]).toMatchObject({
      type: 'device.status_changed',
      deviceId: d.id,
      payload: { status: 'offline', version: 7 },
    });
    await t.close();
  });

  it('[FR-LOG-02] command.completed → command.succeeded {commandId, commandType, capability, value, resultVersion}', async () => {
    const t = await setup();
    const d = addDevice(t.deps, { profile: 'light', initialState: { power: true } }, false);
    const at = t.deps.clock.nowIso();
    t.deps.bus.publish({ type: 'command.completed', command: cmd(d.id, { resultVersion: 4 }), at });
    // toggle: the value is the resulting reported value
    t.deps.bus.publish({
      type: 'command.completed',
      command: cmd(d.id, {
        id: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0002',
        request: { type: 'toggle', capability: 'power' },
      }),
      at,
    });
    expect(logged(t).map((e) => [e.type, e.payload])).toEqual([
      [
        'command.succeeded',
        {
          commandId: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0001',
          commandType: 'set',
          capability: 'brightness',
          value: 40,
          resultVersion: 4,
        },
      ],
      [
        'command.succeeded',
        {
          commandId: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0002',
          commandType: 'toggle',
          capability: 'power',
          value: true,
        },
      ],
    ]);
    await t.close();
  });

  it('[FR-LOG-02] failed, timed_out and rejected commands → command.failed {…, status, error.code, error.message}', async () => {
    const t = await setup();
    const d = addDevice(t.deps, {}, false);
    const at = t.deps.clock.nowIso();
    const outcomes = [
      ['failed', 'DEVICE_OFFLINE', 'Lamp is offline'],
      ['timed_out', 'ADAPTER_TIMEOUT', 'Device did not answer within 5000 ms'],
      ['rejected', 'VALUE_OUT_OF_RANGE', 'brightness must be 0-100'],
    ] as const;
    outcomes.forEach(([status, code, message], i) =>
      t.deps.bus.publish({
        type: 'command.completed',
        command: cmd(d.id, {
          id: `cmd_01JF8Z3W5Q9V2K7M4N6P8R000${i + 3}`,
          request: { type: 'toggle', capability: 'power' },
          status,
          error: { code, message },
        }),
        at,
      }),
    );
    // never published by the command manager, but must not be logged as an outcome
    t.deps.bus.publish({
      type: 'command.completed',
      command: cmd(d.id, { status: 'pending' }),
      at,
    });
    const items = logged(t);
    expect(items.map((e) => e.type)).toEqual([
      'command.failed',
      'command.failed',
      'command.failed',
    ]);
    expect(items.map((e) => e.payload)).toEqual(
      outcomes.map(([status, code, message], i) => ({
        commandId: `cmd_01JF8Z3W5Q9V2K7M4N6P8R000${i + 3}`,
        commandType: 'toggle',
        capability: 'power',
        status,
        error: { code, message },
      })),
    );
    await t.close();
  });

  it('[FR-LOG-03] connection.failure → connection.failure {adapter, error.message}, with and without a device', async () => {
    const t = await setup();
    const d = addDevice(t.deps, {}, false);
    const at = t.deps.clock.nowIso();
    t.deps.bus.publish({
      type: 'connection.failure',
      deviceId: d.id,
      adapter: 'simulator',
      message: 'link lost',
      at,
    });
    t.deps.bus.publish({ type: 'connection.failure', adapter: 'simulator', message: 'down', at });
    const items = logged(t);
    expect(items[0]).toMatchObject({
      type: 'connection.failure',
      deviceId: d.id,
      payload: { adapter: 'simulator', error: { message: 'link lost' } },
    });
    expect(items[1]!.deviceId).toBeUndefined();
    expect(items[1]!.payload).toEqual({ adapter: 'simulator', error: { message: 'down' } });
    await t.close();
  });

  it('[FR-LOG-01] discovery.approved {candidateId} and server.started {bootId, version}', async () => {
    const t = await setup();
    const at = t.deps.clock.nowIso();
    t.deps.bus.publish({
      type: 'discovery.approved',
      candidateId: 'cand_01JF8Z3W5Q9V2K7M4N6P8R0001',
      deviceId: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0009',
      at,
    });
    t.deps.bus.publish({
      type: 'server.started',
      bootId: 'boot_01JF8Z3W5Q9V2K7M4N6P8R0001',
      version: '0.1.0',
      at,
    });
    expect(logged(t).map((e) => [e.type, e.deviceId, e.payload])).toEqual([
      [
        'discovery.approved',
        'dev_01JF8Z3W5Q9V2K7M4N6P8R0009',
        { candidateId: 'cand_01JF8Z3W5Q9V2K7M4N6P8R0001' },
      ],
      [
        'server.started',
        undefined,
        { bootId: 'boot_01JF8Z3W5Q9V2K7M4N6P8R0001', version: '0.1.0' },
      ],
    ]);
    await t.close();
  });

  it('[FR-LOG-04] group.changed and server.status are realtime-only and not logged', async () => {
    const t = await setup();
    const at = t.deps.clock.nowIso();
    t.deps.bus.publish({
      type: 'group.changed',
      groupId: 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001',
      deleted: true,
      at,
    });
    t.deps.bus.publish({ type: 'server.status', status: 'ok', urls: [], at });
    expect(t.deps.repos.events.count()).toBe(0);
    await t.close();
  });

  it('[FR-LOG-01] stops logging after stop(); a failing append is logged, never thrown into the bus', async () => {
    const errors: unknown[] = [];
    const t = await buildTestApp((deps) => createEventsModule(deps), {
      log: {
        debug() {},
        info() {},
        warn() {},
        error: (o) => errors.push(o),
      },
    });
    const orig = t.deps.repos.events.append;
    t.deps.repos.events.append = () => {
      throw new Error('disk full');
    };
    expect(() => addDevice(t.deps)).not.toThrow();
    expect(errors).toHaveLength(1);
    t.deps.repos.events.append = orig;
    await t.close();
    addDevice(t.deps);
    expect(t.deps.repos.events.count()).toBe(0);
  });
});
