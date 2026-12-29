import type { CommandRecord, ServerMessage } from '@nexus/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DeviceStore } from '../../src/store/deviceStore';
import { mergeDevice, pendingCapabilities } from '../../src/store/merge';
import { fixture } from '../mocks/fixtures';
import {
  EMPTY_GROUP_ID,
  GROUP_ID,
  LIGHT_ID,
  SENSOR_ID,
  devId,
  groups,
  lightDevice,
  listDevices,
  stateAt,
} from '../mocks/factories';

function loaded(): DeviceStore {
  const s = new DeviceStore();
  s.applySnapshot(s.beginSnapshot(), listDevices(), groups());
  return s;
}

describe('DeviceStore', () => {
  it('[FR-RT-04] applies a snapshot in registration order and marks the store loaded', () => {
    const s = loaded();
    const snap = s.getSnapshot();
    expect(snap.loaded).toBe(true);
    expect(snap.devices.map((d) => d.id)).toEqual([LIGHT_ID, SENSOR_ID]);
    expect(snap.groups.map((g) => g.name)).toEqual(['Bedroom', 'Empty']);
    expect(s.versionOf(LIGHT_ID)).toBe(7);
  });

  it('[FR-RT-05] ignores a stale device:updated and applies a newer one', () => {
    const s = loaded();
    const stale = fixture<Extract<ServerMessage, { type: 'device:updated' }>>(
      'DeviceUpdatedMessage.brightness',
    );
    stale.data.state.version = 6;
    s.applyMessage(stale);
    expect(s.getSnapshot().byId[LIGHT_ID]!.state!.reported.brightness).toBe(40);
    s.applyMessage(fixture('DeviceUpdatedMessage.brightness'));
    expect(s.getSnapshot().byId[LIGHT_ID]!.state!.reported.brightness).toBe(80);
    expect(s.versionOf(LIGHT_ID)).toBe(8);
  });

  it('[FR-RT-05] device:status carries a version and stale statuses are ignored', () => {
    const s = loaded();
    s.applyMessage(fixture('DeviceStatusMessage.offline')); // sensor v4 offline
    expect(s.getSnapshot().byId[SENSOR_ID]!.status).toBe('offline');
    s.applyStatus(SENSOR_ID, 'online', 4); // duplicate version
    expect(s.getSnapshot().byId[SENSOR_ID]!.status).toBe('offline');
    s.applyStatus(SENSOR_ID, 'online', 5);
    expect(s.getSnapshot().byId[SENSOR_ID]!.status).toBe('online');
  });

  it('[FR-RT-05] does not notify listeners for a duplicate event', () => {
    const s = loaded();
    const l = vi.fn();
    s.subscribe(l);
    s.applyMessage(fixture('DeviceUpdatedMessage.brightness'));
    s.applyMessage(fixture('DeviceUpdatedMessage.brightness'));
    expect(l).toHaveBeenCalledTimes(1);
  });

  it('[FR-RT-02] device:changed applies newer metadata (rev) but keeps state', () => {
    const s = loaded();
    s.applyMessage(fixture('DeviceChangedMessage.renamed'));
    const d = s.getSnapshot().byId[LIGHT_ID]!;
    expect(d.name).toBe('Reading Lamp');
    expect(d.rev).toBe(3);
    expect(d.state?.version).toBe(7);
    s.upsertDevice(lightDevice({ rev: 2, name: 'Old name' }));
    expect(s.getSnapshot().byId[LIGHT_ID]!.name).toBe('Reading Lamp');
  });

  it('[FR-RT-02] device:created appends a new device; device:deleted removes it', () => {
    const s = loaded();
    const created = fixture<Extract<ServerMessage, { type: 'device:created' }>>(
      'DeviceCreatedMessage.light',
    );
    created.data.device.id = devId(3);
    s.applyMessage(created);
    expect(s.getSnapshot().devices.map((d) => d.id)).toEqual([LIGHT_ID, SENSOR_ID, devId(3)]);
    s.applyMessage(fixture('DeviceDeletedMessage.basic')); // removes the sensor
    expect(s.getSnapshot().devices.map((d) => d.id)).toEqual([LIGHT_ID, devId(3)]);
  });

  it('[FR-RT-05] a snapshot fetched before a delete does not resurrect the device', () => {
    const s = loaded();
    const token = s.beginSnapshot();
    s.removeDevice(SENSOR_ID);
    s.applySnapshot(token, listDevices());
    expect(s.getSnapshot().byId[SENSOR_ID]).toBeUndefined();
  });

  it('[FR-RT-04] a snapshot drops devices it does not list, but keeps ones created after it was requested', () => {
    const s = loaded();
    const token = s.beginSnapshot();
    s.upsertDevice(lightDevice({ id: devId(9), name: 'New' }));
    s.applySnapshot(token, [listDevices()[0]!]);
    expect(s.getSnapshot().devices.map((d) => d.id)).toEqual([LIGHT_ID, devId(9)]);
  });

  it('[FR-DEV-07] group:changed updates groups and device.groupIds', () => {
    const s = loaded();
    const g = { ...groups()[1]!, deviceIds: [LIGHT_ID, SENSOR_ID] };
    s.applyGroup(EMPTY_GROUP_ID, g, false);
    expect(s.getSnapshot().byId[SENSOR_ID]!.groupIds).toEqual([EMPTY_GROUP_ID]);
    expect(s.getSnapshot().byId[LIGHT_ID]!.groupIds).toEqual([GROUP_ID, EMPTY_GROUP_ID]);
    s.applyMessage(fixture('GroupChangedMessage.deleted'));
    expect(s.getSnapshot().groups.map((x) => x.id)).toEqual([EMPTY_GROUP_ID]);
    expect(s.getSnapshot().byId[LIGHT_ID]!.groupIds).toEqual([EMPTY_GROUP_ID]);
    s.applyMessage(fixture('GroupChangedMessage.updated'));
    expect(s.getSnapshot().groups.map((x) => x.name)).toEqual(['Bedroom', 'Empty']);
  });

  it('[FR-DEV-07] a group changed after a snapshot was requested survives that snapshot', () => {
    const s = loaded();
    const token = s.beginSnapshot();
    s.applyGroup(GROUP_ID, { ...groups()[0]!, name: 'Master bedroom' }, false);
    s.applyGroup(EMPTY_GROUP_ID, undefined, true);
    s.applySnapshot(token, listDevices(), groups());
    expect(s.getSnapshot().groups.map((g) => g.name)).toEqual(['Master bedroom']);
  });

  it('[FR-CMD-05] keeps a terminal command result over a late pending copy', () => {
    const s = loaded();
    const done = fixture<CommandRecord>('CommandRecord.succeeded');
    s.applyMessage(fixture('CommandResultMessage.ok'));
    s.applyCommand({ ...done, status: 'pending' });
    expect(s.getSnapshot().commands[done.id]!.status).toBe('succeeded');
  });

  it('[FR-RT-04] reset drops everything (new bootId or sign-out)', () => {
    const s = loaded();
    s.setConnection('online');
    s.reset();
    const snap = s.getSnapshot();
    expect(snap.devices).toEqual([]);
    expect(snap.groups).toEqual([]);
    expect(snap.loaded).toBe(false);
    expect(snap.connection).toBe('online');
  });

  it('[FR-RT-05] ignores state for unknown devices and server-only messages', () => {
    const s = loaded();
    const before = s.getSnapshot();
    s.applyState(stateAt(devId(42), 1, {}));
    s.applyStatus(devId(42), 'online', 1);
    s.applyMessage(fixture('ServerStatusMessage.ok'));
    s.applyMessage(fixture('PongMessage.basic'));
    expect(s.getSnapshot()).toBe(before);
  });

  it('[FR-RT-04][FR-RT-05] TST-001-F3: an update that overtakes the post-restart snapshot is kept', () => {
    const s = loaded();
    s.reset(); // new bootId
    const token = s.beginSnapshot();
    s.applyState(stateAt(LIGHT_ID, 9, { power: true, brightness: 99 })); // arrives first
    s.applyStatus(LIGHT_ID, 'offline', 9);
    expect(s.getSnapshot().byId[LIGHT_ID]).toBeUndefined(); // nothing shown before the snapshot
    s.applySnapshot(token, listDevices(), groups()); // older snapshot: light at version 7
    const light = s.getSnapshot().byId[LIGHT_ID]!;
    expect(light.state!.reported.brightness).toBe(99);
    expect(light.status).toBe('offline');
    expect(s.versionOf(LIGHT_ID)).toBe(9);
  });

  it('[FR-RT-05] TST-001-F3: an early update older than the snapshot loses (version rule)', () => {
    const s = new DeviceStore();
    const token = s.beginSnapshot();
    s.applyState(stateAt(LIGHT_ID, 5, { power: false, brightness: 1 }));
    s.applySnapshot(token, listDevices(), groups()); // light at version 7, brightness 40
    expect(s.getSnapshot().byId[LIGHT_ID]!.state!.reported.brightness).toBe(40);
    expect(s.versionOf(LIGHT_ID)).toBe(7);
  });

  it('[FR-RT-02] TST-001-F3: early state for a device not in the snapshot is discarded; device:created merges a newer one', () => {
    const s = new DeviceStore();
    const token = s.beginSnapshot();
    s.applyState(stateAt(devId(42), 3, { power: true }));
    s.applySnapshot(token, listDevices(), groups());
    expect(s.getSnapshot().byId[devId(42)]).toBeUndefined();
    s.applyState(stateAt(devId(43), 4, { power: true })); // before its device:created
    s.upsertDevice(lightDevice({ id: devId(43), state: stateAt(devId(43), 2, { power: false }) }));
    expect(s.getSnapshot().byId[devId(43)]!.state!.reported.power).toBe(true);
    expect(s.versionOf(devId(43))).toBe(4);
    s.removeDevice(devId(43));
    s.applyState(stateAt(devId(43), 5, { power: false })); // late update for a deleted device
    expect(s.getSnapshot().byId[devId(43)]).toBeUndefined();
  });

  it('[FR-UI-05] pendingCapabilities lists desired values not yet reported', () => {
    const d = lightDevice({ state: fixture('DeviceState.pending') });
    expect([...pendingCapabilities(d)]).toEqual(['brightness']);
    expect(pendingCapabilities(lightDevice({ state: undefined })).size).toBe(0);
  });

  it('[FR-RT-05] an unversioned status can be filled in by a later device payload', () => {
    const noState = fixture<ReturnType<typeof lightDevice>>('Device.light');
    const e1 = mergeDevice(undefined, { ...noState, status: 'unknown' });
    const e2 = mergeDevice(e1, { ...noState, status: 'online' });
    expect(e2.device.status).toBe('online');
    expect(mergeDevice(e2, { ...noState, status: 'online' })).toBe(e2);
  });
});

describe('access changes (ADR-0015)', () => {
  it('[FR-RT-04] a device a snapshot dropped comes back with a later one; a deleted one does not', () => {
    const store = new DeviceStore();
    const device = lightDevice();
    const [group] = groups();
    store.applySnapshot(store.beginSnapshot(), [device], [group!]);
    store.applySnapshot(store.beginSnapshot(), [], []); // revoked
    expect(store.getSnapshot().devices).toEqual([]);
    store.applySnapshot(store.beginSnapshot(), [device], [group!]); // granted again
    expect(store.getSnapshot().devices.map((d) => d.id)).toEqual([device.id]);
    expect(store.getSnapshot().groups.map((g) => g.id)).toEqual([group!.id]);

    store.removeDevice(device.id); // device:deleted
    store.applySnapshot(store.beginSnapshot(), [device], [group!]);
    expect(store.getSnapshot().devices).toEqual([]);
  });
});
