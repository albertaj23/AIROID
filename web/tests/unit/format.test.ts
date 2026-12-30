import { describe, expect, it } from 'vitest';
import {
  absoluteTime,
  capabilityLabel,
  durationText,
  commandStatusText,
  describeCommand,
  formatValue,
  relativeTime,
} from '../../src/lib/format';
import { rowsToMetadata, metadataToRows, newRow } from '../../src/lib/metadata';
import { createRequestFromProfile } from '../../src/lib/profiles';
import { fixture } from '../mocks/fixtures';

describe('formatting', () => {
  it('[FR-LOG-04] relative times', () => {
    const t = Date.parse('2026-12-23T10:00:00.000Z');
    const at = (ms: number) => new Date(t - ms).toISOString();
    expect(relativeTime(at(3_000), t)).toBe('just now');
    expect(relativeTime(at(30_000), t)).toBe('30 seconds ago');
    expect(relativeTime(at(5 * 60_000), t)).toBe('5 minutes ago');
    expect(relativeTime(at(2 * 3600_000), t)).toBe('2 hours ago');
    expect(relativeTime(at(26 * 3600_000), t)).toBe('yesterday');
    expect(relativeTime(at(-20_000), t)).toBe('just now'); // hub clock slightly ahead
    expect(relativeTime(at(-2 * 3600_000), t)).toBe('in 2 hours');
    expect(absoluteTime('not a date')).toBe('not a date');
  });

  it('[FR-UI-04] values, labels and commands', () => {
    const cap = fixture<Parameters<typeof formatValue>[1] & object>('IntegerCapability.brightness');
    expect(formatValue(undefined)).toBe('—');
    expect(formatValue(false)).toBe('Off');
    expect(formatValue(40, cap)).toBe('40 %');
    expect(formatValue(3)).toBe('3');
    expect(capabilityLabel({ name: 'temperature_c' })).toBe('Temperature c');
    expect(describeCommand({ type: 'toggle', capability: 'power' })).toBe('Toggle power');
    expect(commandStatusText('timed_out')).toBe('Timed out');
  });

  it('[FR-DEV-04] metadata rows round-trip and basic checks', () => {
    const rows = metadataToRows({ room: 'bedroom', floor: 1, dimmable: true });
    expect(rowsToMetadata(rows)).toEqual({
      ok: true,
      metadata: { room: 'bedroom', floor: 1, dimmable: true },
    });
    expect(rowsToMetadata([...rows, newRow()])).toEqual(rowsToMetadata(rows));
    expect(rowsToMetadata([{ ...newRow(), value: 'x' }])).toEqual({
      ok: false,
      error: 'Every metadata entry needs a key.',
    });
    expect(rowsToMetadata([...rows, { ...newRow(), key: 'room', value: 'x' }])).toEqual({
      ok: false,
      error: 'Duplicate metadata key "room".',
    });
  });

  it('[FR-SIM-02] builds a create request from a profile without groups', () => {
    const profile = fixture<{ items: Parameters<typeof createRequestFromProfile>[0][] }>(
      'SimulatorProfileList.basic',
    ).items[0]!;
    const req = createRequestFromProfile(profile, '  ');
    expect(req.name).toBe('Simulated Light');
    expect(req).not.toHaveProperty('groupIds');
    expect(req.adapterConfig).toEqual({ latencyMs: 50, failureRate: 0, profile: 'light' });
  });
});

describe('durationText (UI-001 hub uptime)', () => {
  it('[FR-UI-07] formats seconds, minutes, hours and days', () => {
    expect(durationText(-5)).toBe('0 s');
    expect(durationText(45_900)).toBe('45 s');
    expect(durationText(71_000)).toBe('1 min');
    expect(durationText((3 * 3600 + 5 * 60) * 1000)).toBe('3 h 5 min');
    expect(durationText((2 * 86400 + 4 * 3600) * 1000)).toBe('2 d 4 h');
  });
});
