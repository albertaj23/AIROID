/**
 * Retention (BE-009 review constraint): at start and on the interval timer only (FakeClock), by age
 * and by count, bounded batches with event-loop yields, never `pending` commands, stops on close.
 */
import { describe, expect, it } from 'vitest';
import type { CommandRecord, EventRecord } from '@nexus/contracts';
import { FakeClock } from '../../../src/core/clock.js';
import { SequentialIdGen } from '../../../src/core/ids.js';
import type { Logger } from '../../../src/core/logger.js';
import { createMemoryRepositories } from '../../../src/core/memory/index.js';
import type { Repositories } from '../../../src/core/repositories.js';
import {
  createEventsModule,
  RETENTION_BATCH_SIZE,
  type EventsModule,
} from '../../../src/modules/events/index.js';
import type { EventsOptions } from '../../../src/modules/events/index.js';
import { createRetention } from '../../../src/modules/events/retention.js';
import { loadConfig } from '../../../src/server/config.js';
import { buildTestApp, type TestApp } from '../../helpers/test-app.js';
import { addDevice, settle } from '../protocol/fixtures.js';

const NOW = '2026-12-23T10:00:00.000Z';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(new Date(NOW).getTime() - ms).toISOString();

const baseConfig = {
  ...loadConfig({ NEXUS_DATA_DIR: '/nonexistent' }),
  eventRetentionDays: 30,
  eventRetentionMaxRows: 10_000,
  retentionIntervalMs: HOUR,
};

interface World {
  repos: Repositories;
  clock: FakeClock;
  ids: SequentialIdGen;
  logs: { level: string; obj: unknown; msg?: string }[];
  log: Logger;
}
function world(): World {
  const logs: World['logs'] = [];
  const rec =
    (level: string) =>
    (obj: object | string, msg?: string): void => {
      logs.push({ level, obj, ...(msg !== undefined ? { msg } : {}) });
    };
  return {
    repos: createMemoryRepositories(),
    clock: new FakeClock(NOW),
    ids: new SequentialIdGen(),
    logs,
    log: { debug: rec('debug'), info: rec('info'), warn: rec('warn'), error: rec('error') },
  };
}

const seedEvents = (w: World, n: number, timestamp: string): EventRecord[] => {
  const out: EventRecord[] = [];
  for (let i = 0; i < n; i++) {
    const e: EventRecord = {
      id: w.ids.next('event'),
      type: 'server.started',
      payload: {},
      timestamp,
    };
    w.repos.events.append(e);
    out.push(e);
  }
  return out;
};

const seedCommand = (w: World, status: CommandRecord['status'], at: string): CommandRecord => {
  const c: CommandRecord = {
    id: w.ids.next('command'),
    deviceId: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0001',
    request: { type: 'toggle', capability: 'power' },
    status,
    createdAt: at,
    ...(status !== 'pending' ? { completedAt: at } : {}),
  };
  w.repos.commands.create(c);
  return c;
};

async function boot(
  w: World,
  config: Partial<typeof baseConfig> = {},
  opts: EventsOptions = {},
): Promise<TestApp<EventsModule>> {
  return buildTestApp((deps) => createEventsModule(deps, opts), {
    repos: w.repos,
    clock: w.clock,
    ids: w.ids,
    log: w.log,
    config: { ...baseConfig, ...config },
  });
}

describe('events module: retention', () => {
  it('[FR-LOG-04] runs once at startup: deletes events older than eventRetentionDays', async () => {
    const w = world();
    seedEvents(w, 5, ago(31 * DAY));
    const keep = seedEvents(w, 3, ago(29 * DAY));
    const t = await boot(w);
    await t.module.retentionIdle();
    expect(w.repos.events.list({ limit: 50 }).items.map((e) => e.id)).toEqual(
      keep.map((e) => e.id).reverse(),
    );
    const summary = w.logs.find((l) => l.msg === 'retention pruned old records');
    expect(summary?.obj).toMatchObject({ events: 5, commands: 0, sessions: 0 });
    await t.close();
  });

  it('[FR-LOG-04] keeps only the newest eventRetentionMaxRows events', async () => {
    const w = world();
    const all = seedEvents(w, 150, ago(HOUR));
    const t = await boot(w, { eventRetentionMaxRows: 100 });
    await t.module.retentionIdle();
    expect(w.repos.events.count()).toBe(100);
    const ids = w.repos.events.list({ limit: 200 }).items.map((e) => e.id);
    expect(ids).toEqual(
      all
        .slice(50)
        .map((e) => e.id)
        .reverse(),
    );
    await t.close();
  });

  it('[FR-LOG-02] prunes finished commands older than the window but never pending ones', async () => {
    const w = world();
    const oldPending = seedCommand(w, 'pending', ago(90 * DAY));
    const oldDone = ['succeeded', 'failed', 'timed_out', 'rejected'].map((s) =>
      seedCommand(w, s as CommandRecord['status'], ago(31 * DAY)),
    );
    const recent = seedCommand(w, 'succeeded', ago(DAY));
    const t = await boot(w);
    await t.module.retentionIdle();
    expect(w.repos.commands.get(oldPending.id)?.status).toBe('pending');
    for (const c of oldDone) expect(w.repos.commands.get(c.id)).toBeUndefined();
    expect(w.repos.commands.get(recent.id)).toBeDefined();
    await t.close();
  });

  it('[NFR-SEC-01] deletes expired and revoked sessions, keeps live ones', async () => {
    const w = world();
    const s = (id: string, expiresAt: string, revokedAt?: string) => ({
      id,
      userId: 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001',
      tokenHash: `hash-${id}`,
      clientType: 'web' as const,
      createdAt: ago(40 * DAY),
      lastSeenAt: ago(DAY),
      expiresAt,
      ...(revokedAt ? { revokedAt } : {}),
    });
    w.repos.sessions.create(s('ses_01JF8Z3W5Q9V2K7M4N6P8R0001', ago(DAY)));
    w.repos.sessions.create(s('ses_01JF8Z3W5Q9V2K7M4N6P8R0002', ago(-DAY), ago(HOUR)));
    w.repos.sessions.create(s('ses_01JF8Z3W5Q9V2K7M4N6P8R0003', ago(-DAY)));
    const t = await boot(w);
    const r = await t.module.runRetention();
    await t.module.retentionIdle();
    expect(w.repos.sessions.findByTokenHash('hash-ses_01JF8Z3W5Q9V2K7M4N6P8R0001')).toBeUndefined();
    expect(w.repos.sessions.findByTokenHash('hash-ses_01JF8Z3W5Q9V2K7M4N6P8R0002')).toBeUndefined();
    expect(w.repos.sessions.findByTokenHash('hash-ses_01JF8Z3W5Q9V2K7M4N6P8R0003')).toBeDefined();
    expect(r.sessions).toBeLessThanOrEqual(2); // the startup pass may already have removed them
    await t.close();
  });

  it('[FR-LOG-04] never runs inline on writes: the log can exceed the cap until the next tick', async () => {
    const w = world();
    const t = await boot(w, { eventRetentionMaxRows: 100 });
    await t.module.retentionIdle();
    let pruneCalls = 0;
    const prune = w.repos.events.prune.bind(w.repos.events);
    w.repos.events.prune = (o) => {
      pruneCalls++;
      return prune(o);
    };
    // 250 persisted events through the bus write path, plus finished commands
    for (let i = 0; i < 250; i++) addDevice(t.deps, { profile: 'light' });
    seedCommand(w, 'succeeded', ago(60 * DAY));
    await settle();
    expect(w.repos.events.count()).toBe(250);
    expect(pruneCalls).toBe(0);

    w.clock.advance(HOUR - 1);
    await settle();
    expect(pruneCalls).toBe(0);
    w.clock.advance(1);
    await t.module.retentionIdle();
    expect(pruneCalls).toBeGreaterThan(0);
    expect(w.repos.events.count()).toBe(100);
    await t.close();
  });

  it('[FR-LOG-04] runs at each interval (FakeClock), not before', async () => {
    const w = world();
    const t = await boot(w);
    await t.module.retentionIdle();
    for (let tick = 1; tick <= 3; tick++) {
      seedEvents(w, 2, ago(40 * DAY));
      w.clock.advance(HOUR / 2);
      await settle();
      expect(w.repos.events.count(), `before tick ${tick}`).toBe(2);
      w.clock.advance(HOUR / 2);
      await t.module.retentionIdle();
      expect(w.repos.events.count(), `after tick ${tick}`).toBe(0);
    }
    expect(w.clock.pendingTimers()).toBe(1);
    await t.close();
  });

  it('[FR-LOG-04] deletes in bounded batches and yields to the event loop between them', async () => {
    const w = world();
    seedEvents(w, 2 * RETENTION_BATCH_SIZE + 250, ago(60 * DAY));
    for (let i = 0; i < RETENTION_BATCH_SIZE + 1; i++) seedCommand(w, 'failed', ago(60 * DAY));
    const limits: number[] = [];
    const prune = w.repos.events.prune.bind(w.repos.events);
    w.repos.events.prune = (o) => {
      limits.push(o.limit);
      return prune(o);
    };
    const cmdLimits: number[] = [];
    const pruneFinished = w.repos.commands.pruneFinished.bind(w.repos.commands);
    w.repos.commands.pruneFinished = (before, limit) => {
      cmdLimits.push(limit);
      return pruneFinished(before, limit);
    };
    let yields = 0;
    const t = await boot(
      w,
      {},
      {
        retention: {
          yieldTurn: async () => {
            yields++;
            await new Promise<void>((r) => setImmediate(r));
          },
        },
      },
    );
    await t.module.retentionIdle();
    expect(limits).toEqual([500, 500, 500]);
    expect(cmdLimits).toEqual([500, 500]);
    expect(yields).toBe(2 + 1);
    expect(w.repos.events.count()).toBe(0);
    await t.close();
  });

  it('[FR-LOG-04] a large prune lets other work run before it finishes (default setImmediate yield)', async () => {
    const w = world();
    seedEvents(w, 2000, ago(60 * DAY));
    const retention = createRetention({
      repos: w.repos,
      clock: w.clock,
      log: w.log,
      config: baseConfig,
      batchSize: 100,
    });
    let otherWorkRan = false;
    const pass = retention.runNow();
    setImmediate(() => (otherWorkRan = w.repos.events.count() > 0));
    const result = await pass;
    expect(result.events).toBe(2000);
    expect(otherWorkRan).toBe(true);
  });

  it('[FR-LOG-04] stops on close: timer cleared, a running pass ends after its current batch', async () => {
    const w = world();
    seedEvents(w, 5 * RETENTION_BATCH_SIZE, ago(60 * DAY));
    let release!: () => void;
    let yields = 0;
    const t = await boot(
      w,
      {},
      {
        retention: {
          yieldTurn: () => {
            yields++;
            return new Promise<void>((r) => (release = r));
          },
        },
      },
    );
    await settle();
    expect(yields).toBe(1); // first batch done, waiting for its turn
    expect(w.repos.events.count()).toBe(4 * RETENTION_BATCH_SIZE);
    const closing = t.close();
    release();
    await closing;
    expect(w.repos.events.count()).toBe(4 * RETENTION_BATCH_SIZE);
    expect(w.clock.pendingTimers()).toBe(0);
    w.clock.advance(10 * HOUR);
    await settle();
    expect(w.repos.events.count()).toBe(4 * RETENTION_BATCH_SIZE);
  });

  it('[FR-LOG-04] one pass at a time: a tick during a running pass is skipped; runNow joins it', async () => {
    const w = world();
    seedEvents(w, 2 * RETENTION_BATCH_SIZE, ago(60 * DAY));
    let calls = 0;
    const prune = w.repos.events.prune.bind(w.repos.events);
    w.repos.events.prune = (o) => {
      calls++;
      return prune(o);
    };
    let release!: () => void;
    let blocked = false;
    const t = await boot(
      w,
      {},
      {
        retention: {
          yieldTurn: () => {
            if (blocked) return Promise.resolve();
            blocked = true;
            return new Promise<void>((r) => (release = r));
          },
        },
      },
    );
    await settle();
    expect(calls).toBe(1);
    const joined = t.module.runRetention();
    w.clock.advance(HOUR); // tick while the startup pass waits between batches
    release();
    await joined;
    await t.module.retentionIdle();
    expect(calls).toBe(3); // one pass: 500, 500, then an empty batch
    expect(w.repos.events.count()).toBe(0);
    await t.close();
  });

  it('[FR-LOG-04] logs nothing when nothing was pruned; a failing batch is logged and the timer keeps running', async () => {
    const w = world();
    const t = await boot(w);
    await t.module.retentionIdle();
    expect(w.logs.filter((l) => l.level === 'info')).toHaveLength(0);
    w.repos.events.prune = () => {
      throw new Error('database is locked');
    };
    seedCommand(w, 'succeeded', ago(60 * DAY));
    w.clock.advance(HOUR);
    await t.module.retentionIdle();
    expect(w.logs.some((l) => l.level === 'error' && l.msg === 'retention batch failed')).toBe(
      true,
    );
    expect(w.logs.find((l) => l.msg === 'retention pruned old records')?.obj).toMatchObject({
      commands: 1,
    });
    expect(w.clock.pendingTimers()).toBe(1);
    await t.close();
  });
});
