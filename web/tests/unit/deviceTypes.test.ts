import { CreateDeviceRequest } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildFeatures,
  createRequestFromFeatures,
  featureId,
  featureToCapability,
  initialValue,
  newFeature,
  type FeatureRow,
} from '../../src/components/capabilities/featureModel';
import { categoryOf } from '../../src/lib/format';
import { countByCategory, parseShow } from '../../src/components/overview/explorerFilter';
import type { UiDevice } from '../../src/api/tolerant';

const row = (patch: Partial<FeatureRow>, key = 1): FeatureRow => ({ ...newFeature(key), ...patch });

describe('categories (UI7-02)', () => {
  it('maps every device type, with generic and unknown types as unknown', () => {
    const types = [
      'light',
      'switch',
      'plug',
      'sensor',
      'thermostat',
      'speaker',
      'generic',
    ] as const;
    expect(types.map((type) => categoryOf({ type }))).toEqual([
      'lights',
      'plugs',
      'plugs',
      'sensors',
      'thermostats',
      'speakers',
      'unknown',
    ]);
    expect(categoryOf({ type: 'light', unknownType: 'door' })).toBe('unknown');
  });

  it('counts per category and ignores a ?show= value it does not know', () => {
    const devices = [{ type: 'plug' }, { type: 'switch' }, { type: 'generic' }] as UiDevice[];
    expect(countByCategory(devices)).toMatchObject({ plugs: 2, unknown: 1, lights: 0 });
    expect(parseShow('sensors')).toBe('sensors');
    expect(parseShow('doors')).toBeNull();
    expect(parseShow(null)).toBeNull();
  });
});

describe('feature rows (UI7-02)', () => {
  it('derives a snake_case identifier and keeps the typed text as the label', () => {
    expect(featureId('Fan speed (%)')).toBe('fan_speed');
    expect(featureId('  2nd Température ')).toBe('nd_temperature');
    expect(featureId('123')).toBe('');
    expect(featureId('x'.repeat(50))).toHaveLength(32);
    expect(featureToCapability(row({ name: ' Fan speed ', writable: false }))).toEqual({
      ok: true,
      capability: { name: 'fan_speed', label: 'Fan speed', writable: false, type: 'boolean' },
    });
  });

  it('builds integer, number, enum and string capabilities', () => {
    const cap = (patch: Partial<FeatureRow>) => {
      const r = featureToCapability(row({ name: 'A', ...patch }));
      if (!r.ok) throw new Error(JSON.stringify(r.errors));
      return r.capability;
    };
    expect(cap({ kind: 'number', unit: 'rpm' })).toMatchObject({
      type: 'integer',
      min: 0,
      max: 100,
      step: 1,
      unit: 'rpm',
    });
    expect(cap({ kind: 'number', step: '0.5' }).type).toBe('number');
    expect(cap({ kind: 'number', step: '' })).not.toHaveProperty('step');
    expect(cap({ kind: 'enum', options: 'low, high,' })).toMatchObject({ values: ['low', 'high'] });
    expect(cap({ kind: 'string' })).toMatchObject({ type: 'string', maxLength: 64 });
  });

  it('reports the contract’s rules per field', () => {
    const errors = (patch: Partial<FeatureRow>) => {
      const r = featureToCapability(row({ name: 'A', ...patch }));
      return r.ok ? [] : Object.keys(r.errors);
    };
    expect(errors({ name: '' })).toEqual(['name']);
    expect(errors({ kind: 'number', min: '10', max: '1' })).toEqual(['min']);
    expect(errors({ kind: 'number', max: '' })).toContain('max');
    expect(errors({ kind: 'number', step: '0' })).toEqual(['step']);
    expect(errors({ kind: 'number', unit: 'x'.repeat(17) })).toEqual(['unit']);
    expect(errors({ kind: 'enum', options: '' })).toEqual(['options']);
    expect(errors({ kind: 'enum', options: 'a, a' })).toEqual(['options']);
    expect(errors({ kind: 'string', maxLength: '0' })).toEqual(['maxLength']);
  });

  it('rejects duplicate names and an empty list', () => {
    const set = buildFeatures([row({ name: 'Power' }, 1), row({ name: 'power' }, 2)]);
    expect(set.valid).toBe(false);
    expect(set.errors.get(2)?.name).toMatch(/already/);
    expect(set.capabilities).toHaveLength(1);
    expect(buildFeatures([]).valid).toBe(false);
  });

  it('builds a valid generic device with a starting value per capability', () => {
    const { capabilities } = buildFeatures([
      row({ name: 'Power' }, 1),
      row({ name: 'Level', kind: 'number', min: '5', writable: false }, 2),
      row({ name: 'Mode', kind: 'enum', options: 'eco, boost' }, 3),
      row({ name: 'Note', kind: 'string' }, 4),
    ]);
    expect(capabilities.map(initialValue)).toEqual([false, 5, 'eco', '']);
    const req = createRequestFromFeatures(capabilities, '  ', ['grp_x']);
    expect(req).toMatchObject({
      name: 'Unknown device',
      type: 'generic',
      connection: 'simulator',
      initialState: { power: false, level: 5, mode: 'eco', note: '' },
      groupIds: ['grp_x'],
    });
    expect(
      CreateDeviceRequest.safeParse(createRequestFromFeatures(capabilities, 'X')).success,
    ).toBe(true);
  });
});
