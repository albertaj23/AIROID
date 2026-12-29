/**
 * Built-in simulator profiles (FR-SIM-01/02, EXECUTION_PLAN §4.8). Served by
 * GET /simulator/profiles so clients build "add device" forms from them (ADR-0007 §6).
 */
import type { AdapterConfig, Capability, SimulatorProfile } from '@nexus/contracts';

/** Defaults applied when a device's adapterConfig leaves a setting out. */
export const SIM_DEFAULTS = { latencyMs: 50, failureRate: 0, tickMs: 5000 } as const;

/** Nominal load a simulated plug draws while on (watts). Override with adapterConfig.loadW. */
export const PLUG_DEFAULT_LOAD_W = 60;

const config = (profile: string): AdapterConfig => ({ profile, ...SIM_DEFAULTS });

const power: Capability = { name: 'power', label: 'Power', type: 'boolean', writable: true };

export const SIMULATOR_PROFILES: SimulatorProfile[] = [
  {
    profile: 'light',
    type: 'light',
    defaultName: 'Simulated Light',
    capabilities: [
      power,
      {
        name: 'brightness',
        label: 'Brightness',
        type: 'integer',
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        writable: true,
      },
      {
        name: 'color_temp',
        label: 'Colour temperature',
        type: 'integer',
        min: 2700,
        max: 6500,
        unit: 'K',
        writable: true,
      },
    ],
    defaultState: { power: false, brightness: 80, color_temp: 3000 },
    defaultConfig: config('light'),
  },
  {
    profile: 'plug',
    type: 'plug',
    defaultName: 'Simulated Plug',
    capabilities: [
      power,
      {
        name: 'power_w',
        label: 'Power draw',
        type: 'number',
        min: 0,
        max: 3680,
        unit: 'W',
        writable: false,
      },
    ],
    defaultState: { power: false, power_w: 0 },
    defaultConfig: config('plug'),
  },
  {
    profile: 'thermostat',
    type: 'thermostat',
    defaultName: 'Simulated Thermostat',
    capabilities: [
      {
        name: 'target_c',
        label: 'Target temperature',
        type: 'number',
        min: 5,
        max: 30,
        step: 0.5,
        unit: '°C',
        writable: true,
      },
      {
        name: 'current_c',
        label: 'Current temperature',
        type: 'number',
        min: -10,
        max: 40,
        unit: '°C',
        writable: false,
      },
      { name: 'mode', label: 'Mode', type: 'enum', values: ['off', 'heat', 'eco'], writable: true },
    ],
    defaultState: { target_c: 21, current_c: 19, mode: 'heat' },
    defaultConfig: config('thermostat'),
  },
  {
    profile: 'sensor',
    type: 'sensor',
    defaultName: 'Simulated Sensor',
    capabilities: [
      {
        name: 'temperature_c',
        label: 'Temperature',
        type: 'number',
        min: -40,
        max: 85,
        step: 0.1,
        unit: '°C',
        writable: false,
      },
      {
        name: 'humidity_pct',
        label: 'Humidity',
        type: 'integer',
        min: 0,
        max: 100,
        unit: '%',
        writable: false,
      },
    ],
    defaultState: { temperature_c: 21, humidity_pct: 45 },
    defaultConfig: config('sensor'),
  },
  {
    profile: 'speaker',
    type: 'speaker',
    defaultName: 'Simulated Speaker',
    capabilities: [
      power,
      {
        name: 'volume',
        label: 'Volume',
        type: 'integer',
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        writable: true,
      },
      { name: 'muted', label: 'Muted', type: 'boolean', writable: true },
    ],
    defaultState: { power: false, volume: 30, muted: false },
    defaultConfig: config('speaker'),
  },
];

export function findProfile(profile: unknown): SimulatorProfile | undefined {
  return typeof profile === 'string'
    ? SIMULATOR_PROFILES.find((p) => p.profile === profile)
    : undefined;
}
