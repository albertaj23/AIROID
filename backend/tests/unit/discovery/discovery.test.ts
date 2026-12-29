import { describe, expect, it } from 'vitest';
import { CandidateListResponse, Device as DeviceSchema } from '@nexus/contracts';
import {
  createDiscoveryModule,
  simulatedDiscoveryProvider,
  type DiscoveryProvider,
} from '../../../src/modules/discovery/index.js';
import { buildTestApp } from '../../helpers/test-app.js';
import { fakeRegistrar } from '../protocol/fixtures.js';

async function setup(extra: DiscoveryProvider[] = []) {
  let registrar!: ReturnType<typeof fakeRegistrar>;
  const t = await buildTestApp((deps) => {
    registrar = fakeRegistrar(deps);
    return createDiscoveryModule(deps, {
      registrar,
      providers: [simulatedDiscoveryProvider(), ...extra],
    });
  });
  const scan = async (payload: object = {}) => {
    const res = await t.inject({ method: 'POST', url: '/api/v1/discovery/scan', payload });
    expect(res.statusCode).toBe(200);
    return CandidateListResponse.parse(res.json()).items;
  };
  const list = async () =>
    CandidateListResponse.parse(
      (await t.inject({ method: 'GET', url: '/api/v1/discovery/candidates' })).json(),
    ).items;
  const approve = (id: string, payload: object = {}) =>
    t.inject({ method: 'POST', url: `/api/v1/discovery/candidates/${id}/approve`, payload });
  const reject = (id: string) =>
    t.inject({ method: 'POST', url: `/api/v1/discovery/candidates/${id}/reject` });
  return { t, registrar, scan, list, approve, reject, deps: t.deps };
}

const UNKNOWN = 'cand_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ';

describe('discovery module', () => {
  it('[FR-DISC-01] [FR-DISC-02] a scan finds one simulated candidate per profile', async () => {
    const { t, scan, deps } = await setup();
    const items = await scan();
    expect(items.map((c) => c.name)).toEqual([
      'Living Room Light',
      'Kitchen Plug',
      'Hallway Thermostat',
      'Garden Sensor',
      'Office Speaker',
    ]);
    for (const c of items) {
      expect(c).toMatchObject({ source: 'simulator', connection: 'simulator', status: 'pending' });
      expect(c.adapterConfig.profile).toBe(c.type);
    }
    // FR-DISC-05: nothing is a device yet
    expect(deps.repos.devices.list()).toEqual([]);
    await t.close();
  });

  it('[FR-DISC-02] re-scanning does not duplicate candidates', async () => {
    const { t, scan, list } = await setup();
    const a = await scan();
    const b = await scan({ sources: ['simulator'] });
    expect(b.map((c) => c.id)).toEqual(a.map((c) => c.id));
    expect(await list()).toHaveLength(5);
    expect(await scan({ sources: ['mdns'] })).toEqual([]);
    await t.close();
  });

  it('[FR-DISC-05] approve registers the device (201), marks the candidate and publishes the event', async () => {
    const { t, scan, list, approve, registrar, deps } = await setup();
    const plug = (await scan()).find((c) => c.name === 'Kitchen Plug')!;
    const group = deps.repos.groups.create({
      id: deps.ids.next('group'),
      name: 'Kitchen',
      deviceIds: [],
      at: deps.clock.nowIso(),
    });
    const res = await approve(plug.id, { name: 'Kettle Plug', groupIds: [group.id] });
    expect(res.statusCode).toBe(201);
    const device = DeviceSchema.parse(res.json());
    expect(device).toMatchObject({
      name: 'Kettle Plug',
      type: 'plug',
      connection: 'simulator',
      groupIds: [group.id],
      capabilities: plug.capabilities,
      adapterConfig: plug.adapterConfig,
    });
    expect(registrar.calls).toEqual([
      expect.objectContaining({
        name: 'Kettle Plug',
        groupIds: [group.id],
        initialState: { power: false, power_w: 0 },
      }),
    ]);
    expect(deps.repos.devices.get(device.id)).toBeDefined();
    expect((await list()).find((c) => c.id === plug.id)!.status).toBe('approved');
    expect(t.events).toContainEqual(
      expect.objectContaining({
        type: 'discovery.approved',
        candidateId: plug.id,
        deviceId: device.id,
      }),
    );
    // not re-offered, cannot be approved twice
    expect((await scan()).map((c) => c.id)).not.toContain(plug.id);
    const again = await approve(plug.id);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('CONFLICT');
    await t.close();
  });

  it('[FR-DISC-05] approve keeps the candidate name by default; unknown candidate → 404', async () => {
    const { t, scan, approve } = await setup();
    const [light] = await scan();
    const res = await approve(light!.id);
    expect(res.statusCode).toBe(201);
    expect(res.json().name).toBe('Living Room Light');
    const missing = await approve(UNKNOWN);
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
    await t.close();
  });

  it('[FR-DISC-05] a failed registration leaves the candidate pending', async () => {
    const { t, scan, list, approve, deps } = await setup();
    const [light] = await scan();
    const res = await approve(light!.id, { groupIds: ['grp_01JF8Z3W5Q9V2K7M4N6P8R0ZZZ'] });
    expect(res.statusCode).toBe(404);
    expect((await list())[0]!.status).toBe('pending');
    expect(deps.repos.devices.list()).toEqual([]);
    await t.close();
  });

  it('[FR-DISC-05] reject → 204; rejected candidates are not re-offered and cannot be approved', async () => {
    const { t, scan, list, approve, reject } = await setup();
    const [light, plug] = await scan();
    const res = await reject(light!.id);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect((await reject(light!.id)).statusCode).toBe(204); // idempotent
    expect((await list()).find((c) => c.id === light!.id)!.status).toBe('rejected');
    expect((await scan()).map((c) => c.id)).not.toContain(light!.id);
    expect((await approve(light!.id)).statusCode).toBe(409);
    expect((await approve(plug!.id)).statusCode).toBe(201);
    const approvedReject = await reject(plug!.id);
    expect(approvedReject.statusCode).toBe(409);
    expect((await reject(UNKNOWN)).statusCode).toBe(404);
    await t.close();
  });

  it('[FR-DISC-03] [FR-DISC-04] other sources plug in through the provider interface; failures are isolated', async () => {
    const mdns: DiscoveryProvider = {
      source: 'mdns',
      scan: async () => [
        {
          key: 'shelly-1._http._tcp',
          name: 'Shelly Relay',
          type: 'switch',
          connection: 'http',
          capabilities: [{ name: 'power', type: 'boolean', writable: true }],
          adapterConfig: { host: '192.168.1.40' },
        },
      ],
    };
    const ssdp: DiscoveryProvider = {
      source: 'ssdp',
      scan: async () => {
        throw new Error('multicast blocked');
      },
    };
    const { t, scan, list } = await setup([mdns, ssdp]);
    const items = await scan({ sources: ['mdns', 'ssdp'] });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ source: 'mdns', name: 'Shelly Relay', connection: 'http' });
    expect(await list()).toHaveLength(1);
    expect(await scan()).toHaveLength(6);
    await t.close();
  });

  it('[FR-DISC-02] the simulated provider can be limited to some profiles', async () => {
    const seeds = await simulatedDiscoveryProvider({ profiles: ['plug'] }).scan();
    expect(seeds.map((s) => s.key)).toEqual(['sim-plug']);
  });

  it('[FR-DISC-01] the service API mirrors the routes', async () => {
    const { t } = await setup();
    const m = t.module;
    expect(m.name).toBe('discovery');
    const [c] = await m.scan();
    m.reject(c!.id);
    expect(m.list()[0]!.status).toBe('rejected');
    expect(() => m.approve(c!.id)).toThrow(/already rejected/);
    await t.close();
  });
});
