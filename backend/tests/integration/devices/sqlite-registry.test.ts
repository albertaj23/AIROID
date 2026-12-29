import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Device, DeviceListResponse, GroupListResponse } from '@nexus/contracts';
import {
  databaseFile,
  openDatabase,
  type DatabaseHandle,
} from '../../../src/database/connection.js';
import { createSqliteRepositories } from '../../../src/database/repositories/index.js';
import { DEVICES, GROUPS, sensorBody, setupRegistry } from './setup.js';

const dirs: string[] = [];
const handles: DatabaseHandle[] = [];
afterEach(() => {
  for (const h of handles.splice(0)) if (h.sqlite.open) h.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('devices and groups on SQLite (BE-001 + BE-003)', () => {
  it('[NFR-REL-03][FR-DEV-01] devices and groups registered over HTTP survive a reopen', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-registry-'));
    dirs.push(dir);
    const file = databaseFile(dir);
    const h1 = openDatabase(file);
    handles.push(h1);
    const s = await setupRegistry({ repos: createSqliteRepositories(h1) });

    const g = await s.createGroup('Hall');
    const light = await s.createDevice({ groupIds: [g.id], metadata: { room: 'hall', floor: 0 } });
    const sensor = Device.parse((await s.post(DEVICES, sensorBody())).json());
    const patched = await s.t.inject({
      method: 'PATCH',
      url: `${DEVICES}/${light.id}`,
      payload: { name: 'Hall Light' },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ rev: 2, groupIds: [g.id] });
    const members = await s.t.inject({
      method: 'PUT',
      url: `${GROUPS}/${g.id}/members`,
      payload: { deviceIds: [sensor.id, light.id] },
    });
    expect(members.json().deviceIds).toEqual([light.id, sensor.id]);
    const throwaway = await s.createDevice({ name: 'Temp' });
    expect(
      (await s.t.inject({ method: 'DELETE', url: `${DEVICES}/${throwaway.id}` })).statusCode,
    ).toBe(204);
    const before = DeviceListResponse.parse(
      (await s.t.inject({ url: `${DEVICES}?include=state` })).json(),
    );
    await s.t.close();
    h1.close();

    const h2 = openDatabase(file);
    handles.push(h2);
    const s2 = await setupRegistry({ repos: createSqliteRepositories(h2) });
    const after = DeviceListResponse.parse(
      (await s2.t.inject({ url: `${DEVICES}?include=state` })).json(),
    );
    expect(after).toEqual(before);
    expect(after.items.map((d) => d.name)).toEqual(['Hall Light', 'Hall Sensor']);
    expect(after.items[1]?.state?.reported).toEqual({ temperature: 21.5 });
    const groups = GroupListResponse.parse((await s2.t.inject({ url: GROUPS })).json());
    expect(groups.items).toMatchObject([{ name: 'Hall', deviceIds: [light.id, sensor.id] }]);
    expect((await s2.t.inject({ url: `${DEVICES}/${throwaway.id}` })).statusCode).toBe(404);
    const dup = await s2.post(GROUPS, { name: 'Hall' });
    expect(dup.statusCode).toBe(409);
    await s2.t.close();
  });
});
