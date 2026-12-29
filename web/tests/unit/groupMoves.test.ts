// useMembershipMoves without React: optimistic change, rollback and Undo (ADR-0012).
import type { Group } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';
import { createMembershipMoves } from '../../src/components/groups/useMembershipMoves';
import { LIGHT_ID, SENSOR_ID, listDevices } from '../mocks/factories';
import { fixture } from '../mocks/fixtures';
import { api, http, HttpResponse, requests } from '../mocks/handlers';
import { installMockApi, server } from '../mocks/server';
import { makeServices } from '../ui/harness';

installMockApi();

const A = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0001';
const B = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0002';

function setup() {
  const services = makeServices();
  const base = fixture<{ items: Group[] }>('GroupListResponse.basic').items[0]!;
  const a: Group = { ...base, id: A, name: 'Alpha', deviceIds: [LIGHT_ID, SENSOR_ID] };
  const b: Group = { ...base, id: B, name: 'Beta', deviceIds: [] };
  services.store.applySnapshot(services.store.beginSnapshot(), listDevices(), [a, b]);
  const ids = (id: string) =>
    services.store.getSnapshot().groups.find((g) => g.id === id)!.deviceIds;
  return { services, moves: createMembershipMoves(services), ids, a, b };
}

const toastText = (s: ReturnType<typeof makeServices>) =>
  s.toasts.getSnapshot().map((t) => t.message);

describe('membership moves', () => {
  it('changes the store before the hub answers and reports what moved', async () => {
    const { services, moves, ids, b } = setup();
    server.use(
      http.post(api('/groups/:id/members'), () =>
        HttpResponse.json({
          group: { ...b, deviceIds: [LIGHT_ID] },
          moved: [{ deviceId: LIGHT_ID, fromGroupId: A, toGroupId: B }],
        }),
      ),
    );
    const done = moves.move([LIGHT_ID], B);
    expect(ids(B)).toEqual([LIGHT_ID]);
    expect(ids(A)).toEqual([SENSOR_ID]);
    expect(services.store.getSnapshot().byId[LIGHT_ID]!.groupIds).toEqual([B]);
    await expect(done).resolves.toEqual({
      moved: [{ deviceId: LIGHT_ID, fromGroupId: A, toGroupId: B }],
    });
    expect(toastText(services)).toEqual(['Moved Bedroom Light to Beta']);
    expect(services.toasts.getSnapshot()[0]!.action!.label).toBe('Undo');
  });

  it('rolls back only the removals that failed', async () => {
    const { services, moves, ids, a } = setup();
    server.use(
      http.delete(api('/groups/:id/members/:deviceId'), ({ params }) =>
        params['deviceId'] === SENSOR_ID
          ? HttpResponse.json(fixture('ErrorResponse.validation'), { status: 400 })
          : HttpResponse.json({
              group: { ...a, deviceIds: [SENSOR_ID] },
              moved: [{ deviceId: LIGHT_ID, fromGroupId: A }],
            }),
      ),
    );
    const out = await moves.move([LIGHT_ID, SENSOR_ID], null);
    expect(out.moved).toEqual([{ deviceId: LIGHT_ID, fromGroupId: A }]);
    expect(out.error).toBeDefined();
    expect(ids(A)).toEqual([SENSOR_ID]);
    expect(toastText(services).join('|')).toMatch(/Could not move Hall Sensor.*Removed Bedroom/);
  });

  it('removes the placeholder group when creating fails', async () => {
    const { services, moves, ids } = setup();
    server.use(
      http.post(api('/groups'), () =>
        HttpResponse.json(fixture('ErrorResponse.validation'), { status: 400 }),
      ),
    );
    const done = moves.move([LIGHT_ID], { newGroupName: 'Office' });
    expect(services.store.getSnapshot().groups.map((g) => g.name)).toContain('Office');
    const out = await done;
    expect(out.moved).toEqual([]);
    expect(services.store.getSnapshot().groups.map((g) => g.name)).toEqual(['Alpha', 'Beta']);
    expect(ids(A)).toEqual([LIGHT_ID, SENSOR_ID].sort());
  });

  it('does nothing when the device is already there', async () => {
    const { services, moves } = setup();
    await expect(moves.move([LIGHT_ID], A)).resolves.toEqual({ moved: [] });
    expect(requests).toHaveLength(0);
    expect(toastText(services)).toEqual([]);
  });

  it('undo of a new-group drop moves the device back and deletes the empty group', async () => {
    const { services, moves, ids, a } = setup();
    const OFFICE = 'grp_01JF8Z3W5Q9V2K7M4N6P8R0003';
    const office: Group = { ...a, id: OFFICE, name: 'Office', deviceIds: [LIGHT_ID] };
    server.use(
      http.post(api('/groups'), () => HttpResponse.json(office, { status: 201 })),
      http.post(api('/groups/:id/members'), () =>
        HttpResponse.json({
          group: { ...a, deviceIds: [LIGHT_ID, SENSOR_ID].sort() },
          moved: [{ deviceId: LIGHT_ID, fromGroupId: OFFICE, toGroupId: A }],
        }),
      ),
      http.delete(api('/groups/:id'), () => new HttpResponse(null, { status: 204 })),
    );
    const out = await moves.move([LIGHT_ID], { newGroupName: 'Office' });
    expect(out.createdGroupId).toBe(OFFICE);
    expect(ids(OFFICE)).toEqual([LIGHT_ID]);
    expect(services.toasts.getSnapshot()[0]!.action!.label).toBe('Undo');
    await moves.undo(out.moved, out.createdGroupId);
    expect(ids(A)).toEqual([LIGHT_ID, SENSOR_ID].sort());
    expect(services.store.getSnapshot().groups.map((g) => g.name)).toEqual(['Alpha', 'Beta']);
    expect(
      requests.some((r) => r.method === 'DELETE' && r.path.endsWith(`/groups/${OFFICE}`)),
    ).toBe(true);
  });

  it('undo skips a device that has been moved again', async () => {
    const { services, moves } = setup();
    await moves.undo([{ deviceId: LIGHT_ID, fromGroupId: A, toGroupId: B }]);
    expect(requests).toHaveLength(0);
    expect(toastText(services)[0]).toMatch(/not moved back/);
  });
});
