import type { EventRecord } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import table from '../../../contracts/fixtures/activity/cases.json';
import type { UiCapability } from '../../src/api/tolerant';
import { describeActivity } from '../../src/lib/activity/sentence';

interface Case {
  name: string;
  event: EventRecord;
  names: { device?: string; room?: string; rooms?: Record<string, string> };
  capabilities?: UiCapability[];
  expect: { sentence: string; detail: string; categories: string[] };
}
const cases = table.cases as unknown as Case[];

describe('[FR-LOG-04] the shared table of activity sentences', () => {
  it('has every event type', () => {
    const types = new Set(cases.map((c) => c.event.type as string));
    for (const t of [
      'device.registered',
      'device.updated',
      'device.removed',
      'device.state_changed',
      'device.status_changed',
      'device.moved',
      'command.succeeded',
      'command.failed',
      'connection.failure',
      'discovery.approved',
      'server.started',
    ])
      expect(types).toContain(t);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const s = describeActivity(c.event, {
      deviceName: c.names.device,
      room: c.names.room,
      rooms: new Map(Object.entries(c.names.rooms ?? {})),
      capabilities: c.capabilities,
    });
    expect({ sentence: s.text, detail: s.detail, categories: s.categories }).toEqual(c.expect);
  });
});
