/**
 * TST-001 chaos: the hub is killed (SIGKILL, by PID) while a command is pending at the adapter,
 * then started again on the same port and data dir (ADR-0005: "on startup, any command left
 * pending becomes failed (INTERNAL, 'server restarted')"; ADR-0004: new bootId → clients resync).
 *
 * The crash happens once in `beforeAll`; each `it` checks one consequence, so a backend finding
 * fails (or is marked) on its own.
 */
import { randomBytes } from 'node:crypto';
import {
  CommandPage,
  CommandRecord,
  DeviceState,
  EventPage,
  ServerInfo,
  type Device,
  type EventRecord,
} from '@nexus/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChaosClient, monotonicViolations } from '../../src/chaos/client.js';
import {
  command,
  converge,
  createLight,
  newToken,
  startChaosHub,
  type ChaosHub,
} from '../../src/chaos/fixtures.js';

let base: ChaosHub;
let client: ChaosClient;
let fast: Device;
let slow: Device;
let pending: CommandRecord;
let pendingVersion: number;
let bootBefore: string;
let bootAfter: string;
let eventsBefore: EventRecord[];
let exit: { code: number | null; signal: NodeJS.Signals | null };
let pidBefore: number | undefined;
let markBeforeKill = 0;
const key = `chaos-kill-${randomBytes(6).toString('hex')}`;

async function allEvents(): Promise<EventRecord[]> {
  return (await base.api.get('/events?limit=200', EventPage)).items;
}

beforeAll(async () => {
  base = await startChaosHub({
    NEXUS_COMMAND_TIMEOUT_MS: '60000', // the adapter would answer after 30 s: never before the kill
    NEXUS_COMMAND_WAIT_MS: '200', // so the POST answers 202 pending at once
    NEXUS_WS_HEARTBEAT_MS: '1000',
  });
  fast = await createLight(base.api, 'Kill Fast Light');
  slow = await createLight(base.api, 'Kill Slow Light', { latencyMs: 30_000, power: false });

  // History from before the crash: it must all survive.
  expect(
    (await command(base.api, fast.id, { type: 'set', capability: 'brightness', value: 33 })).data
      .status,
  ).toBe('succeeded');
  expect(
    (await command(base.api, fast.id, { type: 'toggle', capability: 'power' })).data.status,
  ).toBe('succeeded');

  client = new ChaosClient({ name: 'kill', baseUrl: base.hub.url, token: await newToken(base) });
  await client.start();
  bootBefore = client.bootId!;

  // The doomed command: accepted, desired set, pending at the (slow) adapter.
  const res = await command(base.api, slow.id, {
    type: 'toggle',
    capability: 'power',
    idempotencyKey: key,
  });
  expect(res.status).toBe(202);
  pending = res.data;
  expect(pending.status).toBe('pending');
  await client.until(
    () => client.devices.get(slow.id)?.state?.desired.power === true,
    'desired power=true on the client',
    3000,
  );
  pendingVersion = client.devices.get(slow.id)!.stateVersion;
  eventsBefore = await allEvents();

  // Crash.
  pidBefore = base.hub.pid();
  markBeforeKill = client.mark();
  exit = await base.hub.kill('SIGKILL');
  await client.next('closed', markBeforeKill, 3000);
  await client.next('connect-failed', markBeforeKill, 3000); // nothing listening any more

  await base.hub.restart(); // same port, same data dir
  bootAfter = (await base.api.get('/server/info', ServerInfo)).bootId;
});

afterAll(async () => {
  await client?.stop();
  expect(base?.hub.netViolations() ?? []).toEqual([]);
  await base?.hub.dispose();
});

describe('chaos: hub killed mid-command (TST-001)', () => {
  it('[NFR-REL-02] the hub process was killed by PID with SIGKILL and restarted on the same port and data dir', () => {
    expect(exit.signal).toBe('SIGKILL');
    expect(pidBefore).toBeDefined();
    expect(base.hub.pid()).not.toBe(pidBefore);
    expect(base.hub.starts()).toBe(2);
    expect(base.hub.running()).toBe(true);
  });

  it('[FR-CMD-07][NFR-REL-02] the command pending at the crash is failed with INTERNAL "server restarted"', async () => {
    const after = await base.api.get(`/commands/${pending.id}`, CommandRecord);
    expect(after.status).toBe('failed');
    expect(after.error).toEqual({ code: 'INTERNAL', message: 'server restarted' });
    expect(after.completedAt).toBeDefined();
    expect(after.idempotencyKey).toBe(key);
  });

  it('[FR-CMD-01][CCR-REV-001] retrying the crashed command with its key returns the failed record and does not run it again', async () => {
    const retry = await command(base.api, slow.id, {
      type: 'toggle',
      capability: 'power',
      idempotencyKey: key,
    });
    expect(retry.status).toBe(200);
    expect(retry.data.id).toBe(pending.id);
    expect(retry.data.status).toBe('failed');
    const page = await base.api.get(`/devices/${slow.id}/commands?limit=50`, CommandPage);
    expect(page.items).toHaveLength(1);
  });

  it('[NFR-REL-04][NFR-REL-03] the device keeps its confirmed state after the crash', async () => {
    const state = await base.api.get(`/devices/${slow.id}/state`, DeviceState);
    expect(state.reported.power).toBe(false); // the command never completed
  });

  // FINDING TST-001-F1 (backend, BE-006 follow-up): `commands.start()` marks the pending command
  // failed but leaves `desired` as it was, so every client shows "pending: power on" forever (until
  // the next command on that capability). ADR-0005 step 6: a failure clears desired. Remove
  // `.fails` once the restart path clears desired (with a version bump) for each failed command.
  it('[NFR-REL-04][FR-CMD-07] TST-001-F1 (fixed): the pending value in desired is cleared on restart', async () => {
    const state = await base.api.get(`/devices/${slow.id}/state`, DeviceState);
    expect(
      state.desired,
      'desired after restart (ADR-0005 step 6: failure clears desired)',
    ).toEqual({});
  });

  // FINDING TST-001-F2 (backend, low): the restart failure is stored on the command but never
  // logged: `failPending` publishes no `command.completed`, so the event log (FR-LOG-02) has no
  // `command.failed` for it, while every other failed command has one. Remove `.fails` once it does.
  it('[FR-LOG-02] TST-001-F2 (fixed): the event log records the restart failure of the in-flight command', async () => {
    const failed = (await allEvents()).filter(
      (e) => e.type === 'command.failed' && e.payload.commandId === pending.id,
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]!.payload.error).toMatchObject({ code: 'INTERNAL' });
  });

  it('[FR-RT-03][FR-RT-04] the bootId changes; the client drops its cache, resyncs and converges', async () => {
    expect(bootAfter).not.toBe(bootBefore);
    const cleared = await client.next('cache-cleared', markBeforeKill, 10_000);
    expect(cleared).toMatchObject({ oldBootId: bootBefore, newBootId: bootAfter });
    const synced = await client.next('synced', markBeforeKill, 10_000);
    expect(synced.bootId).toBe(bootAfter);
    await converge(client, base.api);
    expect(client.contractErrors).toEqual([]);
    expect(monotonicViolations(client.applied)).toEqual([]);
    // The client's version for the device never went below what it held before the crash
    // without a cache drop in between (versions are persisted, so they continue).
    expect(client.devices.get(slow.id)!.stateVersion).toBeGreaterThanOrEqual(pendingVersion);
  });

  it('[FR-LOG-01][FR-LOG-02][NFR-REL-03] the event log keeps every event from before the crash, and logs the new start', async () => {
    const after = await allEvents();
    const ids = new Set(after.map((e) => e.id));
    const lost = eventsBefore.filter((e) => !ids.has(e.id));
    expect(lost, 'events lost in the crash').toEqual([]);
    const started = after.filter((e) => e.type === 'server.started');
    expect(started.map((e) => e.payload.bootId)).toContain(bootAfter);
    expect(started.map((e) => e.payload.bootId)).toContain(bootBefore);
    // The history it shows for the fast light is intact.
    const fastEvents = eventsBefore.filter((e) => e.deviceId === fast.id).map((e) => e.type);
    expect(fastEvents).toEqual(expect.arrayContaining(['device.registered', 'command.succeeded']));
  });

  it('[FR-CMD-01][NFR-REL-02] the restarted hub executes commands again', async () => {
    const res = await command(base.api, fast.id, {
      type: 'set',
      capability: 'brightness',
      value: 66,
    });
    expect(res.data.status).toBe('succeeded');
    await converge(client, base.api);
    expect(client.devices.get(fast.id)?.state?.reported.brightness).toBe(66);
  });
});
