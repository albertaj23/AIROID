/**
 * GET /api/v1/events (FR-LOG-04) and retention on the real composition root: SQLite in a temp dir,
 * real auth, FakeClock for retention timing.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_PREFIX, Device, EventPage, LoginResponse } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import type { EventsModule } from '../../../src/modules/events/index.js';
import { createNexusApp, type NexusApp } from '../../../src/server/app.js';
import { loadConfig } from '../../../src/server/config.js';

const EVENTS = `${API_PREFIX}/events`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const env = { NEXUS_BOOTSTRAP_USER: 'admin', NEXUS_BOOTSTRAP_PASSWORD: 'correct-horse-battery' };

let hub: NexusApp;
let clock: FakeClock;
let auth: { authorization: string };
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-events-'));

const get = (url: string, headers: Record<string, string> = auth) =>
  hub.app.inject({ method: 'GET', url, headers });
const page = async (url: string) => {
  const res = await get(url);
  expect(res.statusCode, res.body).toBe(200);
  return EventPage.parse(res.json());
};
const events = () => hub.modules.events as EventsModule;

beforeAll(async () => {
  clock = new FakeClock('2026-12-23T10:00:00.000Z');
  const config = {
    ...loadConfig({ NEXUS_DATA_DIR: dataDir }),
    webDistDir: path.join(dataDir, 'no-web'),
    eventRetentionMaxRows: 100,
  };
  hub = await createNexusApp(config, { env, clock });
  const login = await hub.app.inject({
    method: 'POST',
    url: `${API_PREFIX}/auth/login`,
    payload: { username: 'admin', password: 'correct-horse-battery', clientType: 'android' },
  });
  auth = { authorization: `Bearer ${LoginResponse.parse(login.json()).token}` };
});
afterAll(async () => {
  await hub.app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const createDevice = async (name: string) => {
  const res = await hub.app.inject({
    method: 'POST',
    url: `${API_PREFIX}/devices`,
    headers: auth,
    payload: {
      name,
      type: 'light',
      connection: 'simulator',
      capabilities: [{ name: 'power', type: 'boolean', writable: true }],
      adapterConfig: { profile: 'light', latencyMs: 0 },
      initialState: { power: false },
    },
  });
  expect(res.statusCode, res.body).toBe(201);
  return Device.parse(res.json());
};

describe('GET /api/v1/events', () => {
  it('[FR-LOG-04][NFR-SEC-01] answers 401 without a session', async () => {
    const res = await get(EVENTS, {});
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('[FR-LOG-01][FR-LOG-04] lists server.started and device registrations newest first', async () => {
    const a = await createDevice('Lamp A');
    const b = await createDevice('Lamp B');
    const { items } = await page(`${EVENTS}?type=device.registered`);
    expect(items.map((e) => e.deviceId)).toEqual([b.id, a.id]);
    expect(items[0]!.payload).toEqual({ name: 'Lamp B', type: 'light', connection: 'simulator' });
    const boot = await page(`${EVENTS}?type=server.started`);
    expect(boot.items).toHaveLength(1);
    expect(boot.items[0]!.payload).toEqual({ bootId: hub.bootId, version: '0.1.0' });
  });

  it('[FR-LOG-04] cursor paging walks every event exactly once, newest first', async () => {
    const d = await createDevice('Pager');
    for (let i = 0; i < 6; i++)
      hub.deps.bus.publish({
        type: 'connection.failure',
        deviceId: d.id,
        adapter: 'simulator',
        message: `blip ${i}`,
        at: clock.nowIso(),
      });
    const all = (await page(`${EVENTS}?deviceId=${d.id}&limit=200`)).items;
    expect(all.length).toBeGreaterThanOrEqual(7);
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const p = await page(
        `${EVENTS}?deviceId=${d.id}&limit=3${cursor ? `&before=${cursor}` : ''}`,
      );
      expect(p.items.length).toBeLessThanOrEqual(3);
      seen.push(...p.items.map((e) => e.id));
      cursor = p.nextCursor;
      pages++;
    } while (cursor && pages < 20);
    expect(seen).toEqual(all.map((e) => e.id));
    expect([...seen].sort().reverse()).toEqual(seen);
    expect(all.at(-1)!.type).toBe('device.registered');
  });

  it('[FR-LOG-03][FR-LOG-04] filters by deviceId and type together', async () => {
    const x = await createDevice('Filter X');
    const y = await createDevice('Filter Y');
    for (const id of [x.id, y.id, x.id])
      hub.deps.bus.publish({
        type: 'connection.failure',
        deviceId: id,
        adapter: 'simulator',
        message: 'unreachable',
        at: clock.nowIso(),
      });
    const xs = await page(`${EVENTS}?deviceId=${x.id}&type=connection.failure`);
    expect(xs.items).toHaveLength(2);
    for (const e of xs.items) {
      expect(e.deviceId).toBe(x.id);
      expect(e.payload).toEqual({ adapter: 'simulator', error: { message: 'unreachable' } });
    }
    const types = new Set((await page(`${EVENTS}?deviceId=${y.id}`)).items.map((e) => e.deviceId));
    expect([...types]).toEqual([y.id]);
  });

  it('[FR-LOG-04] rejects an unknown type, a bad deviceId and an out-of-range limit with 400', async () => {
    for (const q of ['type=device.exploded', 'deviceId=nope', 'limit=0', 'limit=201', 'foo=1']) {
      const res = await get(`${EVENTS}?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_FAILED');
    }
  });
});

describe('retention on SQLite (composition root)', () => {
  it('[FR-LOG-04] prunes by age and by count on the interval timer, keeping pending commands', async () => {
    await events().retentionIdle();
    const old = new Date(clock.now().getTime() - 31 * DAY).toISOString();
    const repos = hub.deps.repos;
    for (let i = 0; i < 3; i++)
      repos.events.append({
        id: hub.deps.ids.next('event'),
        type: 'server.started',
        payload: {},
        timestamp: old,
      });
    const device = (await page(`${EVENTS}?type=device.registered&limit=1`)).items[0]!.deviceId!;
    const pending = hub.deps.ids.next('command');
    const finished = hub.deps.ids.next('command');
    repos.commands.create({
      id: pending,
      deviceId: device,
      request: { type: 'toggle', capability: 'power' },
      status: 'pending',
      createdAt: old,
    });
    repos.commands.create({
      id: finished,
      deviceId: device,
      request: { type: 'toggle', capability: 'power' },
      status: 'succeeded',
      createdAt: old,
      completedAt: old,
    });
    // push the log over the 100-row cap through the normal write path
    for (let i = 0; i < 120; i++)
      hub.deps.bus.publish({
        type: 'connection.failure',
        adapter: 'simulator',
        message: `flood ${i}`,
        at: clock.nowIso(),
      });
    expect(repos.events.count()).toBeGreaterThan(120);

    clock.advance(HOUR);
    await events().retentionIdle();
    expect(repos.events.count()).toBe(100);
    const newest = (await page(`${EVENTS}?limit=1`)).items[0]!;
    expect(newest.payload).toEqual({ adapter: 'simulator', error: { message: 'flood 119' } });
    expect((await page(`${EVENTS}?limit=200`)).items.some((e) => e.timestamp === old)).toBe(false);
    expect(repos.commands.get(pending)?.status).toBe('pending');
    expect(repos.commands.get(finished)).toBeUndefined();
  });
});
