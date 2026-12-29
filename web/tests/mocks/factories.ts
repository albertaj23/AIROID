import type { Device, DeviceState, Group, ServerMessage } from '@nexus/contracts';
import { fixture } from './fixtures';

export const LIGHT_ID = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001';
export const SENSOR_ID = 'dev_01JF8Z3W5Q9V2K7M4N6P8R0002';
export const GROUP_ID = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001';
export const EMPTY_GROUP_ID = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0002';
export const BOOT_A = 'boot_01JF8Z3W5Q9V2K7M4N6P8R0001';
export const BOOT_B = 'boot_01JF8Z3W5Q9V2K7M4N6P8R0002';

/** Device ids for generated tests (valid prefixed ULIDs). */
export function devId(n: number): string {
  return `dev_01JF8Z3W5Q9V2K7M4N6P8R${String(n).padStart(4, '0')}`;
}

/** The light from Device.with_state, with overrides. */
export function lightDevice(overrides: Partial<Device> = {}): Device {
  return { ...fixture<Device>('Device.with_state'), ...overrides };
}

export function sensorDevice(overrides: Partial<Device> = {}): Device {
  return { ...listDevices()[1]!, ...overrides };
}

export function listDevices(): Device[] {
  return fixture<{ items: Device[] }>('DeviceListResponse.with_state').items;
}

export function groups(): Group[] {
  return fixture<{ items: Group[] }>('GroupListResponse.basic').items;
}

export function stateAt(
  deviceId: string,
  version: number,
  reported: DeviceState['reported'],
  desired: DeviceState['desired'] = {},
): DeviceState {
  return { deviceId, version, reported, desired, updatedAt: '2026-12-23T10:15:31.123Z' };
}

/** Wrap data in a server envelope, starting from a fixture of the same type. */
export function envelope<T extends ServerMessage['type']>(
  fixtureName: string,
  seq: number,
  data: Extract<ServerMessage, { type: T }>['data'],
  bootId = BOOT_A,
): Extract<ServerMessage, { type: T }> {
  const base = fixture<Extract<ServerMessage, { type: T }>>(fixtureName);
  return { ...base, seq, bootId, id: `msg_${seq}`, data };
}

export function hello(seq = 1, bootId = BOOT_A, heartbeatMs = 15000) {
  const h = fixture<Extract<ServerMessage, { type: 'server:hello' }>>('ServerHello.basic');
  return { ...h, seq, bootId, data: { ...h.data, heartbeatMs } };
}
