/**
 * Discovery module (BE-007, FR-DISC-01…05).
 *
 * Providers scan their source; results become in-memory candidates (ADR-0007 §5). A candidate is
 * keyed by `${source}|${seed.key}`, so re-scanning never duplicates it and approved or rejected
 * candidates are never offered again. Nothing becomes a device until it is approved (FR-DISC-05):
 * approve registers it through the DeviceRegistrar seam (same validation as POST /devices).
 */
import type { CreateDeviceRequest, DiscoveryCandidate, Device } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import type { DeviceRegistrar, ModuleDeps, NexusModule } from '../../server/deps.js';
import type { CandidateSeed, DiscoveryProvider, DiscoverySource } from './providers/types.js';

export type { CandidateSeed, DiscoveryProvider, DiscoverySource } from './providers/types.js';
export {
  simulatedDiscoveryProvider,
  SIMULATED_DEVICE_NAMES,
  type SimulatedDiscoveryOptions,
} from './providers/simulated.js';

export interface DiscoveryCollaborators {
  registrar: DeviceRegistrar;
  providers: DiscoveryProvider[];
}

export interface ApproveOptions {
  name?: string;
  groupIds?: string[];
  networkId?: string;
}

export interface DiscoveryService {
  /** Runs the providers (optionally only some sources) and returns their pending candidates. */
  scan(sources?: DiscoverySource[]): Promise<DiscoveryCandidate[]>;
  list(): DiscoveryCandidate[];
  approve(candidateId: string, opts?: ApproveOptions): Device;
  reject(candidateId: string): void;
}

export type DiscoveryModule = NexusModule & DiscoveryService;

interface Entry {
  candidate: DiscoveryCandidate;
  initialState?: CandidateSeed['initialState'];
}

export function createDiscoveryModule(
  deps: ModuleDeps,
  collaborators: DiscoveryCollaborators,
): DiscoveryModule {
  const { repos, bus, clock, ids, log } = deps;
  // Candidates are the hub's: any network admin sees them, and the first to approve takes one.
  const access = createAccess(repos);
  const { registrar, providers } = collaborators;
  const byId = new Map<string, Entry>();
  const byKey = new Map<string, string>();

  const mustGet = (id: string): Entry => {
    const e = byId.get(id);
    if (!e) throw new NexusError('NOT_FOUND', `Candidate ${id} not found`, { candidateId: id });
    return e;
  };
  const copy = (c: DiscoveryCandidate): DiscoveryCandidate => structuredClone(c);

  const service: DiscoveryService = {
    async scan(sources) {
      const active = providers.filter((p) => !sources || sources.includes(p.source));
      for (const provider of active) {
        let seeds: CandidateSeed[];
        try {
          seeds = await provider.scan();
        } catch (err) {
          log.warn({ err, source: provider.source }, 'discovery provider failed');
          continue;
        }
        for (const seed of seeds) {
          const key = `${provider.source}|${seed.key}`;
          if (byKey.has(key)) continue;
          const candidate: DiscoveryCandidate = {
            id: ids.next('candidate'),
            source: provider.source,
            name: seed.name,
            type: seed.type,
            connection: seed.connection,
            capabilities: structuredClone(seed.capabilities),
            adapterConfig: { ...seed.adapterConfig },
            discoveredAt: clock.nowIso(),
            status: 'pending',
          };
          byKey.set(key, candidate.id);
          byId.set(candidate.id, {
            candidate,
            ...(seed.initialState ? { initialState: { ...seed.initialState } } : {}),
          });
        }
      }
      const scanned = new Set(active.map((p) => p.source));
      return service.list().filter((c) => c.status === 'pending' && scanned.has(c.source));
    },

    list: () => [...byId.values()].map((e) => copy(e.candidate)),

    approve(candidateId, opts = {}) {
      const entry = mustGet(candidateId);
      const c = entry.candidate;
      if (c.status !== 'pending')
        throw new NexusError('CONFLICT', `Candidate ${candidateId} is already ${c.status}`, {
          candidateId,
          status: c.status,
        });
      const request: CreateDeviceRequest = {
        name: opts.name ?? c.name,
        type: c.type,
        connection: c.connection,
        capabilities: structuredClone(c.capabilities),
        adapterConfig: { ...c.adapterConfig },
        ...(opts.groupIds ? { groupIds: opts.groupIds } : {}),
        ...(opts.networkId ? { networkId: opts.networkId } : {}),
        ...(entry.initialState ? { initialState: { ...entry.initialState } } : {}),
      };
      // Throws NexusError (e.g. unknown group, unavailable adapter); the candidate stays pending.
      const device = registrar.register(request);
      c.status = 'approved';
      bus.publish({
        type: 'discovery.approved',
        candidateId,
        deviceId: device.id,
        at: clock.nowIso(),
      });
      return device;
    },

    reject(candidateId) {
      const c = mustGet(candidateId).candidate;
      if (c.status === 'approved')
        throw new NexusError('CONFLICT', `Candidate ${candidateId} is already approved`, {
          candidateId,
          status: c.status,
        });
      c.status = 'rejected';
    },
  };

  return {
    name: 'discovery',
    ...service,
    routes: (scope) => {
      route(
        scope,
        'scanDiscovery',
        async (req) => {
          const body = (req.body ?? {}) as { sources?: DiscoverySource[] };
          return { items: await service.scan(body.sources) };
        },
        { access },
      );
      route(scope, 'listCandidates', async () => ({ items: service.list() }), { access });
      route(
        scope,
        'approveCandidate',
        async (req, reply) => {
          const { id } = req.params as { id: string };
          const body = (req.body ?? {}) as ApproveOptions;
          const networkId = access.targetNetwork(sessionOf(req), body.networkId);
          const device = service.approve(id, { ...body, networkId });
          reply.code(201);
          return device;
        },
        { access },
      );
      route(
        scope,
        'rejectCandidate',
        async (req, reply) => {
          const { id } = req.params as { id: string };
          service.reject(id);
          return reply.code(204).send();
        },
        { access },
      );
    },
  };
}
