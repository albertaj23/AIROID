import type { EventRecord } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import {
  absoluteTime,
  capabilityLabel,
  durationText,
  commandStatusText,
  describeCommand,
  describeEvent,
  formatValue,
  relativeTime,
} from '../../src/lib/format';
import { rowsToMetadata, metadataToRows, newRow } from '../../src/lib/metadata';
import { createRequestFromProfile } from '../../src/lib/profiles';
import { fixture } from '../mocks/fixtures';
import { LIGHT_ID } from '../mocks/factories';

const ev = (
  type: EventRecord['type'],
  payload: Record<string, unknown> = {},
  deviceId?: string,
): EventRecord => ({
  id: 'evt_01JF8Z3W5Q9V2K7M4N6P8R0009',
  type,
  payload,
  timestamp: '2026-12-23T10:15:00.123Z',
  ...(deviceId ? { deviceId } : {}),
});

describe('formatting', () => {
  it('[FR-LOG-04] describes every event type readably', () => {
    expect(describeEvent(ev('device.registered', {}, LIGHT_ID), 'Lamp')).toBe(
      'Lamp was registered',
    );
    expect(describeEvent(ev('device.updated', {}, LIGHT_ID), 'Lamp')).toBe('Lamp was updated');
    expect(describeEvent(ev('device.removed', {}, LIGHT_ID))).toBe('A removed device was removed');
    expect(
      describeEvent(ev('device.state_changed', { changed: ['brightness', 'power'] }), 'Lamp'),
    ).toBe('Lamp: brightness, power changed');
    // BE-009 payloads carry `values` for each changed capability.
    expect(
      describeEvent(
        ev('device.state_changed', {
          changed: ['brightness', 'power'],
          values: { brightness: 70, power: true },
        }),
        'Lamp',
      ),
    ).toBe('Lamp: brightness 70, power On');
    // A removed device: the event's own `name` (device.registered / device.removed payloads).
    expect(describeEvent(ev('device.removed', { name: 'Old Lamp' }, LIGHT_ID))).toBe(
      'Old Lamp was removed',
    );
    expect(
      describeEvent(ev('command.succeeded', { capability: 'power', value: false }), 'Lamp'),
    ).toBe('Lamp: set power to Off');
    expect(describeEvent(ev('device.state_changed'), 'Lamp')).toBe('Lamp: state changed');
    expect(describeEvent(ev('device.status_changed', { status: 'offline' }), 'Lamp')).toBe(
      'Lamp is now offline',
    );
    expect(describeEvent(ev('device.status_changed'), 'Lamp')).toBe('Lamp: status changed');
    expect(describeEvent(fixture('EventRecord.command'), 'Lamp')).toBe(
      'Lamp: set brightness to 80',
    );
    expect(describeEvent(ev('command.succeeded'), 'Lamp')).toBe('Lamp: command succeeded');
    expect(describeEvent(ev('command.failed', { error: { message: 'Timeout' } }), 'Lamp')).toBe(
      'Lamp: command failed (Timeout)',
    );
    expect(describeEvent(ev('command.failed'), 'Lamp')).toBe('Lamp: command failed');
    expect(describeEvent(ev('connection.failure', { reason: 'refused' }))).toBe(
      'The hub: connection failure (refused)',
    );
    expect(describeEvent(ev('connection.failure'), 'Lamp')).toBe('Lamp: connection failure');
    expect(describeEvent(ev('discovery.approved'), 'Plug')).toBe(
      'Plug was approved from discovery',
    );
    expect(describeEvent(fixture('EventRecord.server'))).toBe('The hub started');
  });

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

describe('describeEvent: device.moved with group names', () => {
  const names = new Map([
    ['grp_kitchen', 'Kitchen'],
    ['grp_living', 'Living room'],
  ]);
  const moved = (p: Record<string, unknown>) => ev('device.moved', p, LIGHT_ID);

  it('names both groups when known', () => {
    expect(
      describeEvent(
        moved({ fromGroupId: 'grp_kitchen', toGroupId: 'grp_living' }),
        'Hall light',
        names,
      ),
    ).toBe('Hall light moved from Kitchen to Living room');
  });

  it('reads sensibly when only one side exists', () => {
    expect(describeEvent(moved({ toGroupId: 'grp_living' }), 'Hall light', names)).toBe(
      'Hall light moved to Living room',
    );
    expect(describeEvent(moved({ fromGroupId: 'grp_kitchen' }), 'Hall light', names)).toBe(
      'Hall light left Kitchen',
    );
  });

  it('falls back to the generic text when names are unknown (for example a deleted group)', () => {
    expect(describeEvent(moved({ toGroupId: 'grp_gone' }), 'Hall light', names)).toBe(
      'Hall light moved to another group',
    );
    expect(describeEvent(moved({ fromGroupId: 'grp_gone' }), 'Hall light')).toBe(
      'Hall light left its group',
    );
  });
});
