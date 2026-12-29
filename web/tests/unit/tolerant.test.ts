import { DeviceListResponse, ServerMessage } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../src/api/client';
import { isUnsupported, tolerantParse, type UiDevice } from '../../src/api/tolerant';
import { fixture, forwardFixture } from '../mocks/fixtures';

const FWD = 'DeviceListResponse.unknown_capability';

function jsonFetch(body: unknown): typeof fetch {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
}

describe('tolerant response parsing (ADR-0007, WEB-006)', () => {
  it('[FR-UI-04] the strict contract schema rejects the forward fixture (precondition)', () => {
    expect(DeviceListResponse.safeParse(forwardFixture(FWD)).success).toBe(false);
  });

  it('[FR-UI-04] an unknown capability type becomes "unsupported"; the rest stays strict and intact', () => {
    const r = tolerantParse(DeviceListResponse, forwardFixture(FWD));
    expect(r.success).toBe(true);
    const items = (r.success ? r.data : null) as { items: UiDevice[] };
    expect(items.items.map((d) => d.name)).toEqual(['Garage Door', 'Bedroom Light']);
    const door = items.items[0]!;
    expect(door.capabilities[0]).toEqual({
      name: 'power',
      label: 'Power',
      type: 'boolean',
      writable: true,
    });
    expect(door.capabilities[1]).toEqual({
      type: 'unsupported',
      name: 'open_close',
      label: 'Open / close',
      writable: true,
      originalType: 'action',
    });
    expect(isUnsupported(door.capabilities[1]!)).toBe(true);
    // The fixture's device type "door" is unknown too: held as generic, original kept.
    expect(door.type).toBe('generic');
    expect(door.unknownType).toBe('door');
    expect(items.items[1]!.unknownType).toBeUndefined();
    expect(door.state?.reported).toEqual({ power: true });
  });

  it('[FR-UI-04] does not modify the input, and known payloads parse exactly as before', () => {
    const body = forwardFixture(FWD);
    const before = JSON.stringify(body);
    tolerantParse(DeviceListResponse, body);
    expect(JSON.stringify(body)).toBe(before);
    const known = fixture('DeviceListResponse.with_state');
    expect(tolerantParse(DeviceListResponse, known)).toEqual(DeviceListResponse.safeParse(known));
  });

  it('[FR-UI-04] still rejects real contract violations next to an unknown capability', () => {
    const body = forwardFixture<{ items: Record<string, unknown>[] }>(FWD);
    body.items[0]!.status = 'exploded';
    expect(tolerantParse(DeviceListResponse, body).success).toBe(false);
    const badName = forwardFixture<{ items: { capabilities: Record<string, unknown>[] }[] }>(FWD);
    badName.items[0]!.capabilities[1]!.name = 'Not Snake Case';
    expect(tolerantParse(DeviceListResponse, badName).success).toBe(false);
    expect(tolerantParse(DeviceListResponse, null).success).toBe(false);
  });

  it('[FR-UI-04] drops non-scalar values of an unsupported capability so the state still parses', () => {
    const body = forwardFixture<{ items: { state?: { reported: Record<string, unknown> } }[] }>(
      FWD,
    );
    body.items[0]!.state!.reported.open_close = { position: 40 };
    const r = tolerantParse(DeviceListResponse, body);
    expect(r.success).toBe(true);
    const door = (r.success ? r.data : null) as { items: UiDevice[] };
    expect(door.items[0]!.state?.reported).toEqual({ power: true });
  });

  it('[FR-RT-01] a realtime device:created with an unknown capability type parses too', () => {
    const msg = fixture<{ data: { device: Record<string, unknown> } }>(
      'DeviceCreatedMessage.light',
    );
    msg.data.device.capabilities = forwardFixture<{ items: { capabilities: unknown[] }[] }>(
      FWD,
    ).items[0]!.capabilities;
    expect(ServerMessage.safeParse(msg).success).toBe(false);
    const r = tolerantParse(ServerMessage, msg);
    expect(r.success).toBe(true);
    const dev = (r.success ? r.data : null) as { data: { device: UiDevice } };
    expect(dev.data.device.capabilities.map((c) => c.type)).toEqual(['boolean', 'unsupported']);
  });

  it('[FR-UI-04] the API client loads the forward fixture through its fetch/parse path', async () => {
    const api = createApiClient({ fetch: jsonFetch(forwardFixture(FWD)) });
    const res = await api.listDevices({ include: 'state' });
    expect(res.items).toHaveLength(2);
    expect(res.items[0]!.capabilities.map((c) => c.type)).toEqual(['boolean', 'unsupported']);
  });
});
