// Sample devices for the dev gallery and the Object tests (UI2-05). Shapes follow the simulator
// profiles (backend/src/adapters/simulator/profiles.ts). Never real data: names say "Sample".
import type { ScalarValue } from '@nexus/contracts';
import type { UiCapability, UiDevice } from '../../api/tolerant';

export type Status = UiDevice['status'];
export type State = Record<string, ScalarValue>;

const bool = (name: string, writable = true): UiCapability => ({ name, type: 'boolean', writable });
const int = (
  name: string,
  min: number,
  max: number,
  unit?: string,
  writable = true,
): UiCapability => ({
  name,
  type: 'integer',
  min,
  max,
  step: 1,
  ...(unit ? { unit } : {}),
  writable,
});
const num = (
  name: string,
  min: number,
  max: number,
  step: number | undefined,
  unit: string,
  writable: boolean,
): UiCapability => ({
  name,
  type: 'number',
  min,
  max,
  ...(step ? { step } : {}),
  unit,
  writable,
});

const CAPS = {
  light: [bool('power'), int('brightness', 0, 100, '%'), int('color_temp', 2700, 6500, 'K')],
  plug: [bool('power'), num('power_w', 0, 3680, undefined, 'W', false)],
  thermostat: [
    num('target_c', 5, 30, 0.5, '°C', true),
    num('current_c', -10, 40, undefined, '°C', false),
    { name: 'mode', type: 'enum', values: ['off', 'heat', 'eco'], writable: true },
  ],
  sensor: [
    num('temperature_c', -40, 85, 0.1, '°C', false),
    int('humidity_pct', 0, 100, '%', false),
  ],
  speaker: [bool('power'), int('volume', 0, 100, '%'), bool('muted')],
  generic: [
    int('level', 0, 100, '%', false),
    { name: 'label', type: 'string', maxLength: 16, writable: false },
  ],
} satisfies Record<string, UiCapability[]>;

export function sampleDevice(
  type: SampleType,
  id: string,
  reported: State,
  status: Status = 'online',
  desired: State = {},
): UiDevice {
  return {
    id: `dev_sample_${id}`,
    name: `Sample ${type}`,
    type: type as UiDevice['type'],
    status,
    connection: 'simulator',
    capabilities: CAPS[type],
    metadata: {},
    adapterConfig: { profile: type },
    groupIds: [],
    rev: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    state: {
      deviceId: `dev_sample_${id}`,
      version: 1,
      reported,
      desired,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  } as UiDevice;
}

export type SampleType = keyof typeof CAPS;
