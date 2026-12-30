import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { HealthResponse, UdpEndpoint, UdpRelayEndpoint } from '@nexus/contracts';
import type { AdapterContext } from '../core/adapter.js';
import { createSimulatorAdapter } from '../adapters/simulator/index.js';
import { createUdpAdapter, type UdpAdapter } from '../adapters/udp/index.js';
import { InProcessEventBus, type EventBus } from '../core/bus.js';
import { systemClock, type Clock } from '../core/clock.js';
import { ulidIdGen, type IdGen } from '../core/ids.js';
import type { Logger } from '../core/logger.js';
import type { Repositories } from '../core/repositories.js';
import { seededRng, systemRng, type Rng } from '../core/rng.js';
import { databaseFile, openDatabase, type DatabaseHandle } from '../database/connection.js';
import { createDailyCopy } from '../database/dailyCopy.js';
import { createSqliteRepositories } from '../database/repositories/index.js';
import { createAuthModule } from '../modules/auth/index.js';
import { createCommandsModule } from '../modules/commands/index.js';
import { createDevicesModule } from '../modules/devices/index.js';
import { createDiscoveryModule, simulatedDiscoveryProvider } from '../modules/discovery/index.js';
import { createEventsModule } from '../modules/events/index.js';
import { createGroupsModule } from '../modules/groups/index.js';
import { createNetworkModule } from '../modules/network/index.js';
import { createProtocolModule } from '../modules/protocol/index.js';
import { createStateModule } from '../modules/state/index.js';
import { createTenancyModule } from '../modules/tenancy/index.js';
import { createUserGroupsModule } from '../modules/userGroups/index.js';
import { createMasterKey, createUdpKeyStore, createUdpModule } from '../modules/udp/index.js';
import { createWebSocketHub } from '../websocket/index.js';
import type { NexusConfig } from './config.js';
import type { ModuleDeps, NexusModule } from './deps.js';
import { apiNotFound, createHttpServer, route } from './http.js';

export const SERVER_VERSION = '0.1.0';

export interface BuildOptions {
  logger?: boolean;
  /** Injected for tests; default: SQLite at <dataDir>/nexus.db. */
  repos?: Repositories;
  clock?: Clock;
  ids?: IdGen;
  rng?: Rng;
  /** Environment for bootstrap + NEXUS_SIM_SEED; default process.env. */
  env?: NodeJS.ProcessEnv;
}

export interface NexusApp {
  app: FastifyInstance;
  deps: ModuleDeps;
  modules: Record<string, NexusModule>;
  bootId: string;
}

/**
 * Composition root (coordinator-owned): builds ports, wires modules and their collaborators,
 * registers public routes (health, login) and the authenticated scope (everything else), starts
 * modules, and stops them (reverse order) + closes the database when the app closes.
 */
export async function createNexusApp(
  config: NexusConfig,
  opts: BuildOptions = {},
): Promise<NexusApp> {
  const env = opts.env ?? process.env;
  const simSeed = env.NEXUS_SIM_SEED;
  if (simSeed !== undefined && simSeed !== '' && !/^-?\d+$/.test(simSeed))
    throw new Error(`NEXUS_SIM_SEED must be an integer, got "${simSeed}"`);
  // The Mac's own names (mDNS `<name>.local` in LAN mode) are accepted Host values (TST-003-F12).
  const machine = os
    .hostname()
    .toLowerCase()
    .replace(/\.local$/, '');
  const app = await createHttpServer({
    logger: opts.logger ? { level: config.logLevel } : false,
    allowedHostNames: () => [machine, `${machine}.local`],
    hosted: config.hosted,
  });
  const log = app.log as unknown as Logger;

  let db: DatabaseHandle | undefined;
  let repos = opts.repos;
  if (!repos) {
    db = openDatabase(databaseFile(config.dataDir));
    if (db.backup) log.warn({ backup: db.backup }, 'copied the database before upgrading it');
    repos = createSqliteRepositories(db);
  }
  const clock = opts.clock ?? systemClock;
  const seed = env.NEXUS_SIM_SEED;
  const deps: ModuleDeps = {
    repos,
    bus: new InProcessEventBus(log) as EventBus,
    clock,
    ids: opts.ids ?? ulidIdGen(clock),
    rng: opts.rng ?? (seed !== undefined && seed !== '' ? seededRng(Number(seed)) : systemRng()),
    log,
    config,
  };
  const bootId = deps.ids.next('boot');

  // ---- modules (order = start order; stop runs in reverse) ----
  // events first: it subscribes to the bus when created and must stop last (BE-009)
  const events = createEventsModule(deps);
  // `network` is created further down; these run only once requests arrive.
  const auth = createAuthModule(deps, {
    env,
    hubUrls: () => network.urls(),
    port: () => network.port(),
  });
  const state = createStateModule(deps);
  // UDP devices (ADR-0013). The key store works even with UDP off, so a key can still be revoked.
  const master = createMasterKey({
    ...(env.NEXUS_SECRET_KEY ? { envValue: env.NEXUS_SECRET_KEY } : {}),
    dataDir: config.dataDir,
    log,
  });
  const udpKeys = createUdpKeyStore({ repos, master, clock, log });
  const udpConfig = config.udp;
  let udpAdapter: UdpAdapter | undefined;
  const protocol = createProtocolModule(deps, {
    adapterFactories: [
      createSimulatorAdapter,
      ...(udpConfig
        ? [
            (ctx: AdapterContext) =>
              (udpAdapter = createUdpAdapter(ctx, {
                ...(udpConfig.direct
                  ? { direct: { host: config.host, port: udpConfig.direct.port } }
                  : {}),
                ...(udpConfig.relay
                  ? {
                      relay: {
                        host: udpConfig.relay.host,
                        port: udpConfig.relay.port,
                        hubId: Buffer.from(udpConfig.relay.hubId, 'hex'),
                        secret: Buffer.from(udpConfig.relay.secret, 'base64url'),
                      },
                    }
                  : {}),
                lookupPsk: udpKeys.lookup,
                offlineAfterMs: udpConfig.offlineAfterMs,
                commandTimeoutMs: config.commandTimeoutMs,
              })),
          ]
        : []),
    ],
    state,
  });
  /** Where devices reach the hub; no secrets. */
  const udpDirect = (): UdpEndpoint | undefined => {
    const port = udpAdapter?.directPort();
    if (port === undefined) return undefined;
    // In LAN mode with no network yet there is no URL: fall back to the bind address.
    const url = network.urls()[0];
    const host = udpConfig?.direct?.publicHost ?? (url ? new URL(url).hostname : config.host);
    return { host: host.replace(/^\[|\]$/g, ''), port };
  };
  const udpRelay = (): UdpRelayEndpoint | undefined => {
    const r = udpConfig?.relay;
    return r ? { host: r.host, port: r.port, hubId: r.hubId } : undefined;
  };
  const devices = createDevicesModule(deps, { adapters: protocol });
  const udp = createUdpModule(deps, {
    registrar: devices,
    keys: udpKeys,
    link: {
      direct: udpDirect,
      relay: udpRelay,
      forget: (deviceId) => udpAdapter?.forget(deviceId),
    },
  });
  const groups = createGroupsModule(deps);
  const userGroups = createUserGroupsModule(deps);
  const tenancy = createTenancyModule(deps, { master });
  const commands = createCommandsModule(deps, { state, protocol });
  const discovery = createDiscoveryModule(deps, {
    registrar: devices,
    providers: [simulatedDiscoveryProvider()],
  });
  // WS hub after the modules it fans out for; it closes its sockets in preClose (before any stop).
  const websocket = createWebSocketHub(deps, { auth: auth.services, bootId });
  const network = createNetworkModule(deps, {
    bootId,
    version: SERVER_VERSION,
    boundAddress: () => app.server.address(),
    udpInfo: () => {
      const direct = udpDirect();
      const relay = udpRelay();
      const relayStatus = udpAdapter?.relayStatus();
      return direct || relay
        ? {
            ...(direct ? { direct } : {}),
            ...(relay ? { relay } : {}),
            ...(relayStatus ? { relayStatus } : {}),
          }
        : undefined;
    },
  });
  // events first (logs everything, stops last); network last so it stops first:
  // `server:status shutting_down` goes out while the rest still runs.
  const ordered: NexusModule[] = [
    events,
    auth,
    commands,
    state,
    devices,
    udp,
    groups,
    userGroups,
    tenancy,
    discovery,
    protocol,
    websocket,
    network,
  ];

  // ---- public routes ----
  const startedAt = process.hrtime.bigint();
  route(app, 'getHealth', async (req, reply) => {
    try {
      repos.users.count(); // one cheap read: a hub without its database is not healthy
    } catch (err) {
      req.log.error({ err }, 'health check: the database did not answer');
      const error = {
        code: 'INTERNAL' as const,
        message: 'The hub cannot read its database',
        requestId: String(req.id),
      };
      return reply.code(503).send({ error });
    }
    const health: HealthResponse = {
      status: 'ok',
      version: SERVER_VERSION,
      uptimeSeconds: Number(process.hrtime.bigint() - startedAt) / 1e9,
    };
    return health;
  });
  for (const m of ordered) if (m.publicRoutes) await m.publicRoutes(app);

  // Lets links to this hub open the Android app. No sign-in: Android asks before anyone has.
  const certs = config.androidCerts;
  if (certs)
    app.get('/.well-known/assetlinks.json', async (_req, reply) =>
      reply.type('application/json').send([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'com.nexus.android',
            sha256_cert_fingerprints: certs,
          },
        },
      ]),
    );

  // ---- authenticated scope (NFR-SEC-01) ----
  await app.register(async (scope) => {
    scope.addHook('onRequest', auth.requireAuth);
    for (const m of ordered) if (m.routes) await m.routes(scope);
  });

  // ---- integrated web server (SRS §6.4) ----
  const hasWeb = fs.existsSync(`${config.webDistDir}/index.html`);
  // Files present at startup get their own routes (wildcard: false: traversal attempts never
  // reach the filesystem). index.html is never cached, so browsers pick up a rebuild.
  if (hasWeb)
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      wildcard: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.header('cache-control', 'no-cache');
      },
    });
  // A web rebuild while the hub runs writes new hashed names under /assets/; serve them by a
  // strict file-name match (no slashes, no dots-only names), so no restart is needed.
  const REBUILT_ASSET = /^\/assets\/([A-Za-z0-9_-][A-Za-z0-9_.-]*)$/;
  app.setNotFoundHandler((req, reply) => {
    const pathname = req.url.split('?')[0] ?? '';
    const rebuilt = REBUILT_ASSET.exec(pathname);
    if (
      hasWeb &&
      (req.method === 'GET' || req.method === 'HEAD') &&
      rebuilt &&
      fs.existsSync(path.join(config.webDistDir, 'assets', rebuilt[1]!))
    )
      return reply.sendFile(`assets/${rebuilt[1]}`);
    // SPA fallback only for app routes: a missing script or stylesheet must be a real 404, not
    // index.html (which a browser can't run as a module, leaving a blank page).
    const isAsset = pathname.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(pathname);
    if (hasWeb && req.method === 'GET' && !isAsset && !/^\/api(\/|\?|$)/.test(req.url)) {
      return reply.type('text/html').header('cache-control', 'no-cache').sendFile('index.html');
    }
    return apiNotFound(req, reply);
  });

  // ---- lifecycle ----
  for (const m of ordered) await m.start?.();
  deps.bus.publish({ type: 'server.started', bootId, version: SERVER_VERSION, at: clock.nowIso() });
  // The online hub's own copy of its database (WAVE8_PLAN §4.6).
  const dailyCopy =
    config.hosted && db
      ? createDailyCopy({ sqlite: db.sqlite, file: db.file, clock, log })
      : undefined;
  dailyCopy?.start();
  app.addHook('onListen', async () => network.listening());
  app.addHook('onClose', async () => {
    for (const m of [...ordered].reverse()) {
      try {
        await m.stop?.();
      } catch (err) {
        log.error({ err, module: m.name }, 'module stop failed');
      }
    }
    await dailyCopy?.stop();
    db?.close();
  });

  return {
    app,
    deps,
    bootId,
    modules: {
      auth,
      state,
      protocol,
      devices,
      udp,
      groups,
      userGroups,
      tenancy,
      commands,
      discovery,
      events,
      network,
      websocket,
    },
  };
}

/** Back-compatible helper: the Fastify instance only. */
export async function buildApp(
  config: NexusConfig,
  opts: BuildOptions = {},
): Promise<FastifyInstance> {
  return (await createNexusApp(config, opts)).app;
}
