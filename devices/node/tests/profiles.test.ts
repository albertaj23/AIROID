import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCli, parseEndpoint } from '../src/args.js';
import { driftState, parseProfile, PROFILES, rejectCommand } from '../src/index.js';

const thermostat = readFileSync(new URL('../profiles/thermostat.json', import.meta.url), 'utf8');

describe('profiles', () => {
  it('accepts the built-in profiles and the sample file', () => {
    for (const profile of [...Object.values(PROFILES), JSON.parse(thermostat)]) {
      expect(() => parseProfile(profile)).not.toThrow();
    }
  });

  it('rejects invalid profiles', () => {
    expect(() => parseProfile({})).toThrow(/capabilities/);
    expect(() => parseProfile({ capabilities: [{ name: 'x' }], state: {} })).toThrow(/invalid cap/);
    expect(() => parseProfile({ capabilities: [] })).toThrow(/state/);
    expect(() =>
      parseProfile({ capabilities: [], state: {}, drift: { x: { step: 1, min: 0, max: 1 } } }),
    ).toThrow(/drift/);
  });

  it('checks enum and number commands', () => {
    const profile = parseProfile(JSON.parse(thermostat));
    expect(rejectCommand(profile, 'mode', 'heat')).toBeNull();
    expect(rejectCommand(profile, 'mode', 'auto')).not.toBeNull();
    expect(rejectCommand(profile, 'target', 21.5)).toBeNull();
    expect(rejectCommand(profile, 'temperature', 21)).toMatch(/read-only/);
  });

  it('drifts within bounds, and reads 0 while off', () => {
    const state = { ...PROFILES.sensor.state };
    for (let i = 0; i < 100; i += 1) driftState(PROFILES.sensor, state, () => 1);
    expect(state).toEqual({ temperature: 26, humidity: 60 });
    const plug = { power: false, power_draw: 40 };
    expect(driftState(PROFILES.plug, plug, () => 0.5)).toBe(true);
    expect(plug.power_draw).toBe(0);
  });
});

describe('command line', () => {
  const read = () => thermostat;

  it('parses direct and relay targets, and the key from the environment', () => {
    expect(parseCli(['--id', 'dev_a', '--key', 'k', '--hub', 'hub.local:5684'], {}, read)).toEqual({
      deviceId: 'dev_a',
      key: 'k',
      profile: 'light',
      hub: { host: 'hub.local', port: 5684 },
    });
    const relay = parseCli(
      ['--id', 'dev_a', '--relay', '[::1]:9', '--hub-id', 'ab', '--profile', 't.json'],
      { NEXUS_DEVICE_KEY: 'k' },
      read,
    );
    expect(relay.relay).toEqual({ host: '::1', port: 9, hubId: 'ab' });
    expect(relay.profile).toMatchObject({ state: { mode: 'off' } });
  });

  it('rejects incomplete arguments', () => {
    expect(() => parseCli(['--id', 'dev_a'], {}, read)).toThrow(/key/);
    expect(() => parseCli(['--id', 'a', '--key', 'k'], {}, read)).toThrow(/exactly one/);
    expect(() => parseCli(['--id', 'a', '--key', 'k', '--relay', 'h:1'], {}, read)).toThrow(
      /hub-id/,
    );
    expect(() => parseEndpoint('nohost')).toThrow();
    expect(() => parseEndpoint('h:70000')).toThrow();
  });
});
