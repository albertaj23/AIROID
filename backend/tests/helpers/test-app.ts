/**
 * Test harness for module route plugins (Wave 2, coordinator-owned).
 *
 *   const t = await buildTestApp((deps) => createDevicesModule(deps, { adapters: allowAll }));
 *   const res = await t.inject({ method: 'POST', url: '/api/v1/devices', payload: {...} });
 *   expect(t.events.map(e => e.type)).toContain('device.created');
 *
 * Uses in-memory repositories, FakeClock, SequentialIdGen and a recording event bus, the same
 * HTTP foundation as production (zod validation, contract response checks, error mapping) and
 * NO auth (the composition root adds auth; BE-002 tests auth on its own). Every request is made
 * as the hub owner who administers Home, since routes ask who is calling (ADR-0015).
 */
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { InProcessEventBus, type DomainEvent } from '../../src/core/bus.js';
import { FakeClock } from '../../src/core/clock.js';
import { SequentialIdGen } from '../../src/core/ids.js';
import { silentLogger } from '../../src/core/logger.js';
import { createMemoryRepositories } from '../../src/core/memory/index.js';
import { HOME_NETWORK_ID } from '../../src/core/repositories.js';
import { seededRng } from '../../src/core/rng.js';
import { loadConfig } from '../../src/server/config.js';
import type { ModuleDeps, NexusModule } from '../../src/server/deps.js';
import { apiNotFound, createHttpServer } from '../../src/server/http.js';

export interface TestApp<M extends NexusModule> {
  app: FastifyInstance;
  deps: ModuleDeps & { clock: FakeClock; ids: SequentialIdGen };
  module: M;
  /** Every domain event published so far, in order. */
  events: DomainEvent[];
  inject(opts: InjectOptions): Promise<LightMyRequestResponse>;
  close(): Promise<void>;
}

export function makeDeps(
  overrides: Partial<ModuleDeps> = {},
): ModuleDeps & { clock: FakeClock; ids: SequentialIdGen } {
  const clock = new FakeClock('2026-12-23T10:00:00.000Z');
  return {
    repos: createMemoryRepositories(),
    bus: new InProcessEventBus(silentLogger),
    clock,
    ids: new SequentialIdGen(),
    rng: seededRng(1),
    log: silentLogger,
    config: loadConfig({ NEXUS_DATA_DIR: '/nonexistent' }),
    ...overrides,
  } as ModuleDeps & { clock: FakeClock; ids: SequentialIdGen };
}

export async function buildTestApp<M extends NexusModule>(
  factory: (deps: ModuleDeps) => M,
  overrides: Partial<ModuleDeps> = {},
): Promise<TestApp<M>> {
  const deps = makeDeps(overrides);
  const events: DomainEvent[] = [];
  deps.bus.subscribe((e) => events.push(e));
  const module = factory(deps);
  const caller = 'usr_01JF8Z3W5Q9V2K7M4N6P8R0001';
  const app = await createHttpServer();
  app.addHook('onRequest', async (req) => {
    req.auth = {
      user: {
        id: caller,
        username: 'admin',
        role: 'admin',
        status: 'active',
        createdAt: '2026-12-23T10:00:00.000Z',
      },
    } as NonNullable<typeof req.auth>;
  });
  if (module.publicRoutes) await module.publicRoutes(app);
  if (module.routes) await module.routes(app);
  app.setNotFoundHandler(apiNotFound);
  await module.start?.();
  // Only when the module made no account of its own (auth bootstraps the first one in start()).
  if (deps.repos.users.count() === 0) {
    deps.repos.users.create({
      id: caller,
      username: 'test-app-admin',
      passwordHash: '',
      at: deps.clock.nowIso(),
      role: 'admin',
    });
    deps.repos.networks.putMember({
      networkId: HOME_NETWORK_ID,
      userId: caller,
      role: 'admin',
      status: 'active',
      at: deps.clock.nowIso(),
    });
  }
  await app.ready();
  return {
    app,
    deps,
    module,
    events,
    inject: (o) => app.inject(o),
    close: async () => {
      await module.stop?.();
      await app.close();
    },
  };
}
