import '../../src/net-guard.setup.js';
import { CommandRequest, IdempotencyKey, type Capability } from '@nexus/contracts';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildRequest,
  commandFor,
  MIX,
  newCollector,
  recordLatency,
  recordResponse,
  writable,
  type MixDevice,
} from '../../src/load/rest-mix.js';
import { parseOptions, DEFAULTS } from '../../src/load/options.js';
import { seededRng } from '../../src/load/stats.js';

// The capabilities of the built-in simulator profiles (backend/src/adapters/simulator/profiles.ts).
const power: Capability = { name: 'power', type: 'boolean', writable: true };
const light: MixDevice = {
  id: 'dev_light',
  capabilities: [
    power,
    { name: 'brightness', type: 'integer', min: 0, max: 100, step: 1, writable: true },
    { name: 'color_temp', type: 'integer', min: 2700, max: 6500, writable: true },
  ],
};
const thermostat: MixDevice = {
  id: 'dev_thermo',
  capabilities: [
    { name: 'target_c', type: 'number', min: 5, max: 30, step: 0.5, writable: true },
    { name: 'current_c', type: 'number', min: -10, max: 40, writable: false },
    { name: 'mode', type: 'enum', values: ['off', 'heat', 'eco'], writable: true },
  ],
};
const sensor: MixDevice = {
  id: 'dev_sensor',
  capabilities: [{ name: 'temperature_c', type: 'number', min: -40, max: 85, writable: false }],
};
const speaker: MixDevice = {
  id: 'dev_speaker',
  capabilities: [
    power,
    { name: 'volume', type: 'integer', min: 0, max: 100, step: 1, writable: true },
    { name: 'muted', type: 'boolean', writable: true },
  ],
};
const auth = { bearer: 'tok', cookie: 'nexus_session=abc', origin: 'http://127.0.0.1:4567' };

/** The hub's own range/step rule for one value (FR-CMD-03), restated for the check. */
function valid(cap: Capability, cmd: CommandRequest): boolean {
  if (cmd.type === 'toggle') return cap.type === 'boolean';
  const v = cmd.value;
  if (cap.type === 'enum') return typeof v === 'string' && cap.values.includes(v);
  if (cap.type === 'integer' || cap.type === 'number') {
    if (typeof v !== 'number' || v < cap.min || v > cap.max) return false;
    if (cap.type === 'integer' && !Number.isInteger(v)) return false;
    if (cap.step === undefined) return true;
    const k = (v - cap.min) / cap.step;
    return Math.abs(k - Math.round(k)) < 1e-9;
  }
  return false;
}

describe('REST load mix', () => {
  it('[FR-CMD-03] property: every generated command is contract-valid and in range for its capability', () => {
    fc.assert(
      fc.property(fc.integer(), fc.constantFrom(light, thermostat, speaker), (seed, dev) => {
        const rng = seededRng(seed);
        for (let i = 0; i < 20; i++) {
          const cmd = commandFor(dev, rng, `load-test-${i}`);
          expect(cmd).toBeDefined();
          const parsed = CommandRequest.parse(cmd);
          const cap = dev.capabilities.find((c) => c.name === parsed.capability);
          expect(cap?.writable).toBe(true);
          expect(valid(cap as Capability, parsed)).toBe(true);
        }
      }),
    );
    expect(writable(sensor)).toEqual([]);
    expect(commandFor(sensor, seededRng(1), 'load-test-0')).toBeUndefined();
  });

  it('[FR-CMD-01][CCR-REV-001] every command carries a fresh, valid idempotency key', () => {
    const ctx = {
      devices: [light, sensor],
      commandable: [light],
      auth,
      rng: seededRng(3),
      runId: 'ab12cd34',
    };
    const keys = new Set<string>();
    for (let n = 0; n < 500; n++) {
      const r = buildRequest('command', n, ctx);
      const body = CommandRequest.parse(JSON.parse(r.body ?? ''));
      expect(IdempotencyKey.safeParse(body.idempotencyKey).success).toBe(true);
      keys.add(String(body.idempotencyKey));
    }
    expect(keys.size).toBe(500);
  });

  it('[NFR-SEC-05][FR-AUTH-03] requests alternate Bearer and cookie; cookie writes carry the Origin', () => {
    const ctx = { devices: [light], commandable: [light], auth, rng: seededRng(5), runId: 'r' };
    const bearerCmd = buildRequest('command', 0, ctx);
    expect(bearerCmd.headers.authorization).toBe('Bearer tok');
    expect(bearerCmd.headers.cookie).toBeUndefined();
    expect(bearerCmd.headers.origin).toBeUndefined();
    expect(bearerCmd).toMatchObject({ method: 'POST', path: '/api/v1/devices/dev_light/commands' });
    const cookieCmd = buildRequest('command', 1, ctx);
    expect(cookieCmd.headers).toMatchObject({
      cookie: 'nexus_session=abc',
      origin: 'http://127.0.0.1:4567',
      'content-type': 'application/json',
    });
    expect(cookieCmd.headers.authorization).toBeUndefined();
    const cookieGet = buildRequest('listDevices', 3, ctx);
    expect(cookieGet).toMatchObject({ method: 'GET', path: '/api/v1/devices?include=state' });
    expect(cookieGet.headers.origin).toBeUndefined();
    expect(cookieGet.body).toBeUndefined();
    expect(buildRequest('listEvents', 0, ctx).path).toBe('/api/v1/events?limit=50');
    expect(buildRequest('getDevice', 0, ctx).path).toBe('/api/v1/devices/dev_light');
  });

  it('[NFR-PERF-01] the mix covers list-with-state, get, command and events', () => {
    expect(new Set(MIX)).toEqual(new Set(['listDevices', 'getDevice', 'command', 'listEvents']));
  });

  it('[NFR-PERF-01] collector: non-2xx and non-succeeded commands are errors; latencies per route', () => {
    const c = newCollector();
    recordResponse(
      c,
      'command',
      200,
      JSON.stringify({ id: 'cmd_1', deviceId: 'dev_a', status: 'succeeded' }),
    );
    recordResponse(
      c,
      'command',
      202,
      JSON.stringify({ id: 'cmd_2', deviceId: 'dev_a', status: 'pending' }),
    );
    recordResponse(c, 'command', 200, 'not json');
    recordResponse(c, 'getDevice', 404, '{"error":{}}');
    recordResponse(c, 'listEvents', 200, '{"items":[]}');
    expect(c.commands.map((x) => x.id)).toEqual(['cmd_1', 'cmd_2']);
    expect(c.commandFailures).toBe(2);
    expect(c.errorSamples).toHaveLength(3);
    recordLatency(c, 'getDevice', 200, 4.5);
    recordLatency(c, 'getDevice', 404, 1);
    expect(c.byRoute.get('getDevice')?.latencies).toEqual([4.5, 1]);
    expect([...(c.byRoute.get('getDevice')?.statuses ?? [])]).toEqual([
      [200, 1],
      [404, 1],
    ]);
  });
});

describe('load options', () => {
  it('[NFR-PERF-03] defaults are the G10 settings: 20 WS clients, 50 rps, 30 s', () => {
    expect(parseOptions([])).toEqual(DEFAULTS);
    expect(DEFAULTS).toMatchObject({ wsClients: 20, targetRps: 50, durationS: 30 });
  });

  it('parses flags, rejects bad values and unknown flags, caps connections at the rate', () => {
    expect(parseOptions(['--duration', '60', '--clients', '40'])).toMatchObject({
      durationS: 60,
      wsClients: 40,
    });
    expect(parseOptions(['--rate', '4']).connections).toBe(4);
    expect(() => parseOptions(['--duration', '2'])).toThrow(/--duration/);
    expect(() => parseOptions(['--rate', '1.5'])).toThrow(/--rate/);
    expect(() => parseOptions(['--bogus', '1'])).toThrow();
  });
});
