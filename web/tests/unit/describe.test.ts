import { describe as suite, expect, it } from 'vitest';
import { describe } from '../../src/components/objects/describe';
import { sampleDevice } from '../../src/components/objects/sampleDevices';

const named = <T extends { name: string }>(d: T, name: string): T => ({ ...d, name });

suite('describe()', () => {
  it('light: on, off, offline, unknown, pending', () => {
    const on = named(sampleDevice('light', 'l', { power: true, brightness: 60 }), 'Hall light');
    expect(describe(on)).toBe('Hall light, online, on, brightness 60 percent');
    expect(
      describe({ ...on, state: { ...on.state!, reported: { power: false, brightness: 60 } } }),
    ).toBe('Hall light, online, off');
    expect(describe({ ...on, status: 'offline' })).toBe('Hall light, offline');
    expect(describe({ ...on, status: 'unknown' })).toBe('Hall light, unknown');
    expect(describe(on, { brightness: 80 })).toBe(
      'Hall light, online, on, brightness 60 percent, sending',
    );
    const pending = { ...on, state: { ...on.state!, desired: { power: false } } };
    expect(describe(pending)).toMatch(/, sending$/);
  });

  it('plug and switch', () => {
    const plug = named(sampleDevice('plug', 'p', { power: true, power_w: 1180.4 }), 'Kettle plug');
    expect(describe(plug)).toBe('Kettle plug, online, on, drawing 1180.4 watts');
    expect(
      describe({ ...plug, state: { ...plug.state!, reported: { power: false, power_w: 0 } } }),
    ).toBe('Kettle plug, online, off');
    expect(describe({ ...plug, status: 'offline' })).toBe('Kettle plug, offline');
    expect(describe({ ...plug, type: 'switch' })).toContain('on, drawing');
    expect(describe(plug, { power: false })).toMatch(/sending$/);
  });

  it('plug without power_w declares no draw', () => {
    const p = sampleDevice('plug', 'p', { power: true, power_w: 500 });
    const noW = { ...p, capabilities: p.capabilities.filter((c) => c.name !== 'power_w') };
    expect(describe(noW)).toBe('Sample plug, online, on');
  });

  it('thermostat', () => {
    const t = named(
      sampleDevice('thermostat', 't', { target_c: 21, current_c: 20.5, mode: 'heat' }),
      'Living thermostat',
    );
    expect(describe(t)).toBe('Living thermostat, online, 20.5 degrees, target 21, heat');
    expect(describe({ ...t, status: 'unknown' })).toBe('Living thermostat, unknown');
    expect(describe(t, { target_c: 23 })).toMatch(/heat, sending$/);
  });

  it('sensor', () => {
    const s = named(
      sampleDevice('sensor', 's', { temperature_c: 21.44, humidity_pct: 45 }),
      'Hall sensor',
    );
    expect(describe(s)).toBe('Hall sensor, online, temperature 21.4 degrees, humidity 45 percent');
    expect(describe({ ...s, status: 'offline' })).toBe('Hall sensor, offline');
  });

  it('speaker', () => {
    const sp = named(
      sampleDevice('speaker', 'k', { power: true, volume: 40, muted: true }),
      'Kitchen speaker',
    );
    expect(describe(sp)).toBe('Kitchen speaker, online, on, volume 40, muted');
    expect(
      describe({
        ...sp,
        state: { ...sp.state!, reported: { power: false, volume: 40, muted: true } },
      }),
    ).toBe('Kitchen speaker, online, off');
    expect(describe({ ...sp, status: 'offline' })).toBe('Kitchen speaker, offline');
    expect(describe(sp, { volume: 60 })).toMatch(/muted, sending$/);
  });

  it('generic (and unknown types) lists up to two readouts', () => {
    const g = named(sampleDevice('generic', 'g', { level: 62, label: 'door' }), 'Door module');
    expect(describe(g)).toBe('Door module, online, level 62 %, label door');
    expect(describe({ ...g, status: 'unknown' })).toBe('Door module, unknown');
    expect(describe(g, { level: 1 })).toMatch(/sending$/);
  });

  it('ignores values of capabilities the device does not declare, and empty desired is not pending', () => {
    const l = sampleDevice('light', 'l', { power: true, brightness: 10 });
    const stray = {
      ...l,
      state: { ...l.state!, reported: { power: true, brightness: 10, power_w: 5 } },
    };
    expect(describe(stray)).not.toContain('watts');
    expect(describe(l, {})).not.toContain('sending');
  });
});
