/**
 * Network manager (BE-010, NFR-SEC-07, SRS §8.1/§8.3, FR-DISC-03, ADR-0006).
 *
 *  - Loopback mode (default): the hub is reachable at its loopback URL only; no mDNS, no polling.
 *  - LAN mode (NEXUS_LAN=1): URLs are the private IPv4 addresses of real interfaces (see
 *    interfaces.ts), `_nexus._tcp` is advertised over mDNS, and the interface table is polled on
 *    the injected Clock; when the URL list changes a `server.status` domain event is published
 *    (the WS hub sends it to clients as `server:status`).
 *  - `GET /server/info` (authenticated) reports bootId, versions, lan, urls and mdns.
 *
 * The bound port comes from the HTTP server after listen (config.port may be 0), via the injected
 * `boundAddress()`; `listening()` is called once the server is bound (onListen hook in app.ts).
 */
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import {
  API_PREFIX,
  PROTOCOL_VERSION,
  type ServerInfo,
  type ServerUdpInfo,
} from '@nexus/contracts';
import type { TimerHandle } from '../../core/clock.js';
import { route } from '../../server/http.js';
import { createAccess } from '../access/index.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import { lanUrls, systemInterfaces, type InterfaceSource } from './interfaces.js';
import { bonjourAdvertiser, MDNS_SERVICE_TYPE, type MdnsAdvertiser } from './mdns.js';

export {
  EXCLUDED_INTERFACE_PREFIXES,
  isExcludedInterface,
  isPrivateIPv4,
  lanAddresses,
  lanUrls,
  systemInterfaces,
  type InterfaceSource,
  type InterfaceTable,
  type LanAddress,
} from './interfaces.js';
export {
  buildConnectLink,
  CONNECT_LINK_PREFIX,
  hubOrigin,
  renderConnectQr,
  type QrRenderOptions,
} from './connect-link.js';
export {
  bonjourAdvertiser,
  MDNS_SERVICE_TYPE,
  type BonjourLike,
  type MdnsAdvertisement,
  type MdnsAdvertiser,
} from './mdns.js';
export { renderStartupBanner, type BannerOptions } from './banner.js';

export const DEFAULT_INTERFACE_POLL_MS = 10_000;

export interface NetworkCollaborators {
  bootId: string;
  version: string;
  /** Address the HTTP server is bound to (`app.server.address()`); null before listen. */
  boundAddress: () => AddressInfo | string | null;
  /** Default: os.networkInterfaces. */
  interfaces?: InterfaceSource;
  /** Default: bonjour-service, created only in LAN mode. */
  advertiser?: MdnsAdvertiser;
  /** Interface poll period in LAN mode. Default 10 s. */
  pollIntervalMs?: number;
  /** mDNS instance name. Default "Nexus hub (<hostname>)". */
  serviceName?: string;
  /** UDP device endpoints (ADR-0013), added to /server/info for network admins. */
  udpInfo?: () => ServerUdpInfo | undefined;
}

export interface NetworkService {
  /** The `/server/info` body. */
  info(): ServerInfo;
  /** URLs clients can use right now. */
  urls(): string[];
  /** The port actually bound (config.port until the server listens). */
  port(): number;
  /** Called once the HTTP server is bound: starts mDNS (LAN) and interface watching. */
  listening(): void;
  /** Publishes `server.status` shutting_down once (before WS clients are closed). */
  shuttingDown(): void;
  /** Re-reads the interfaces now; publishes `server.status` if the URL list changed. */
  refresh(): void;
}

export type NetworkModule = NexusModule & NetworkService;

const loopbackHost = (host: string): string => {
  if (host === '0.0.0.0' || host === '::' || host === '') return '127.0.0.1';
  return host.includes(':') ? `[${host}]` : host;
};

export function createNetworkModule(
  deps: ModuleDeps,
  collaborators: NetworkCollaborators,
): NetworkModule {
  const { bus, clock, config, log, repos } = deps;
  const access = createAccess(repos);
  const { bootId, version, boundAddress } = collaborators;
  const interfaces = collaborators.interfaces ?? systemInterfaces;
  const pollMs = collaborators.pollIntervalMs ?? DEFAULT_INTERFACE_POLL_MS;
  const startedAt = clock.nowIso();

  let advertiser = collaborators.advertiser;
  let advertising = false;
  let isListening = false;
  let stopped = false;
  let announcedShutdown = false;
  let timer: TimerHandle | undefined;
  let lastUrls: string[] = [];

  const port = (): number => {
    const a = boundAddress();
    return a && typeof a === 'object' ? a.port : config.port;
  };

  const urls = (): string[] => {
    // Online, the public address is the only way in: no interface is read.
    if (config.hosted) return [config.hosted.publicUrl];
    if (!config.lan) return [`http://${loopbackHost(config.host)}:${port()}`];
    try {
      return lanUrls(interfaces(), port());
    } catch (err) {
      log.warn({ err }, 'reading network interfaces failed');
      return [];
    }
  };

  const publishStatus = (list: string[]) =>
    bus.publish({
      type: 'server.status',
      status: list.length > 0 ? 'ok' : 'degraded',
      urls: list,
      at: clock.nowIso(),
    });

  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

  const service: NetworkService = {
    info: () => ({
      name: 'nexus',
      version,
      protocolVersion: PROTOCOL_VERSION,
      bootId,
      startedAt,
      lan: config.lan,
      urls: urls(),
      mdns: advertising,
    }),
    urls,
    port,

    refresh() {
      if (stopped) return;
      const next = urls();
      if (same(next, lastUrls)) return;
      log.info({ urls: next, previous: lastUrls }, 'hub URLs changed');
      lastUrls = next;
      publishStatus(next);
    },

    listening() {
      if (isListening || stopped) return;
      isListening = true;
      lastUrls = urls();
      if (config.lan) {
        advertiser ??= bonjourAdvertiser({ log });
        advertising = advertiser.publish({
          name: collaborators.serviceName ?? `Nexus hub (${os.hostname()})`,
          type: MDNS_SERVICE_TYPE,
          protocol: 'tcp',
          port: port(),
          txt: { version, protocol: String(PROTOCOL_VERSION), api: API_PREFIX },
        });
        const tick = () => {
          timer = undefined;
          if (stopped) return;
          service.refresh();
          timer = clock.setTimeout(tick, pollMs);
        };
        timer = clock.setTimeout(tick, pollMs);
      }
      publishStatus(lastUrls);
    },

    shuttingDown() {
      if (announcedShutdown) return;
      announcedShutdown = true;
      bus.publish({ type: 'server.status', status: 'shutting_down', urls: [], at: clock.nowIso() });
    },
  };

  return {
    name: 'network',
    ...service,
    routes(scope) {
      route(scope, 'getServerInfo', async (req): Promise<ServerInfo> => {
        const admin = !!req.auth && access.managedNetworkIds(req.auth).size > 0;
        const udp = admin ? collaborators.udpInfo?.() : undefined;
        return { ...service.info(), ...(udp ? { udp } : {}) };
      });
    },
    async stop() {
      if (stopped) return;
      service.shuttingDown();
      stopped = true;
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
      if (advertising && advertiser) {
        advertising = false;
        await advertiser.unpublish();
      }
    },
  };
}
