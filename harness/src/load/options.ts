/**
 * Command-line options of the load run (TST-002):
 *
 *   tsx --conditions=source src/load/run.ts [--duration 30] [--rate 50] [--connections 10]
 *       [--clients 20] [--devices 15] [--probe-devices 2] [--probe-interval 250] [--seed 4242]
 *
 * Defaults are the G10 settings: 20 WS clients, about 50 rps of REST, 30 s.
 */
import { parseArgs } from 'node:util';
import type { LoadConfig } from './report.js';

export const DEFAULTS: LoadConfig = {
  durationS: 30,
  targetRps: 50,
  connections: 10,
  wsClients: 20,
  devices: 15,
  probeDevices: 2,
  probeIntervalMs: 250,
  seed: 4242,
};

const LIMITS: Record<keyof LoadConfig, [number, number]> = {
  durationS: [5, 3600],
  targetRps: [1, 5000],
  connections: [1, 500],
  wsClients: [2, 1000],
  devices: [5, 1000],
  probeDevices: [1, 50],
  probeIntervalMs: [20, 60_000],
  seed: [0, 2 ** 31 - 1],
};

const FLAGS: Record<string, keyof LoadConfig> = {
  duration: 'durationS',
  rate: 'targetRps',
  connections: 'connections',
  clients: 'wsClients',
  devices: 'devices',
  'probe-devices': 'probeDevices',
  'probe-interval': 'probeIntervalMs',
  seed: 'seed',
};

export function parseOptions(argv: readonly string[]): LoadConfig {
  const { values } = parseArgs({
    args: [...argv],
    options: Object.fromEntries(Object.keys(FLAGS).map((f) => [f, { type: 'string' as const }])),
    strict: true,
    allowPositionals: false,
  });
  const cfg: LoadConfig = { ...DEFAULTS };
  for (const [flag, key] of Object.entries(FLAGS)) {
    const raw = (values as Record<string, string | undefined>)[flag];
    if (raw === undefined) continue;
    const n = Number(raw);
    const [min, max] = LIMITS[key];
    if (!Number.isInteger(n) || n < min || n > max)
      throw new Error(`--${flag} must be an integer ${min}-${max}, got "${raw}"`);
    cfg[key] = n;
  }
  // autocannon caps connections at the overall rate.
  cfg.connections = Math.min(cfg.connections, cfg.targetRps);
  return cfg;
}
