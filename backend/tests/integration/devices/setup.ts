/** Shared setup for device and group integration tests: both modules on one test app. */
import type { Capability } from '@nexus/contracts';
import type { ModuleDeps, NexusModule } from '../../../src/server/deps.js';
import { createDevicesModule, type DevicesModule } from '../../../src/modules/devices/index.js';
import { createGroupsModule } from '../../../src/modules/groups/index.js';
import { buildTestApp } from '../../helpers/test-app.js';

export const DEVICES = '/api/v1/devices';
export const GROUPS = '/api/v1/groups';
export const MISSING_DEVICE = 'dev_00000000000000000000000ZZZ';
export const MISSING_GROUP = 'grp_00000000000000000000000ZZZ';

/** Only the simulator adapter is available, as in the MVP. */
export const simulatorOnly = { isAvailable: (t: string) => t === 'simulator' };

export const power: Capability = { name: 'power', type: 'boolean', writable: true };
export const brightness: Capability = {
  name: 'brightness',
  type: 'integer',
  min: 0,
  max: 100,
  unit: '%',
  writable: true,
};
export const temperature: Capability = {
  name: 'temperature',
  type: 'number',
  min: -40,
  max: 85,
  unit: '°C',
  writable: false,
};

export const lightBody = (over: Record<string, unknown> = {}) => ({
  name: 'Bedroom Light',
  type: 'light',
  connection: 'simulator',
  capabilities: [power, brightness],
  metadata: { room: 'bedroom' },
  adapterConfig: { profile: 'light' },
  initialState: { power: false, brightness: 0 },
  ...over,
});

export const sensorBody = (over: Record<string, unknown> = {}) => ({
  name: 'Hall Sensor',
  type: 'sensor',
  connection: 'simulator',
  capabilities: [temperature],
  initialState: { temperature: 21.5 },
  ...over,
});

export async function setupRegistry(overrides: Partial<ModuleDeps> = {}) {
  let devices!: DevicesModule;
  const t = await buildTestApp((deps): NexusModule => {
    devices = createDevicesModule(deps, { adapters: simulatorOnly });
    const groups = createGroupsModule(deps);
    return {
      name: 'registry',
      routes: async (scope) => {
        await devices.routes!(scope);
        await groups.routes!(scope);
      },
    };
  }, overrides);
  const post = (url: string, payload: object) => t.inject({ method: 'POST', url, payload });
  const createDevice = async (over: Record<string, unknown> = {}) => {
    const res = await post(DEVICES, lightBody(over));
    if (res.statusCode !== 201) throw new Error(`createDevice ${res.statusCode}: ${res.body}`);
    return res.json();
  };
  const createGroup = async (name: string, deviceIds?: string[]) => {
    const res = await post(GROUPS, { name, ...(deviceIds ? { deviceIds } : {}) });
    if (res.statusCode !== 201) throw new Error(`createGroup ${res.statusCode}: ${res.body}`);
    return res.json();
  };
  return { t, devices, post, createDevice, createGroup };
}
