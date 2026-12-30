/**
 * Event manager (BE-009, FR-LOG-01…04, WBS 2.8.1/2.8.3).
 *
 *  - Subscribes to the bus when created (so events published by other modules' start() are kept)
 *    and appends one EventRecord per loggable domain event (mapping.ts; payload keys in README.md).
 *  - GET /api/v1/events: newest first, cursor = id of the last item, filters deviceId and type.
 *  - Retention (retention.ts): at start and then on config.retentionIntervalMs, never on writes.
 *
 * Command history (WBS 2.8.2) is served by the commands module (listDeviceCommands, getCommand);
 * this module only adds command outcomes to the event log and prunes old finished commands.
 *
 * Wiring: create it before the modules that publish during start(), and list it first in the
 * start order so it is stopped last (its unsubscribe and retention stop run after the others).
 */
import type { EventRecord, EventType } from '@nexus/contracts';
import type { DomainEvent, Unsubscribe } from '../../core/bus.js';
import { actingNow } from '../../core/actor.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import { mapDomainEvent, type MappingContext } from './mapping.js';
import { createRetention, type RetentionOptions, type RetentionResult } from './retention.js';

export { mapDomainEvent } from './mapping.js';
export type { MappedEvent, MappingContext } from './mapping.js';
export { RETENTION_BATCH_SIZE, type RetentionResult } from './retention.js';

export interface EventsOptions {
  /** Retention tuning for tests (batch size, yield function). */
  retention?: Pick<RetentionOptions, 'batchSize' | 'yieldTurn'>;
}

export interface EventsModule extends NexusModule {
  /** Runs a retention pass now (or joins the running one). */
  runRetention(): Promise<RetentionResult>;
  /** Resolves when no retention pass is running. */
  retentionIdle(): Promise<void>;
}

/** Logged with the person who was acting; the rest comes from devices or the hub itself. */
const CAUSED_BY_PEOPLE: ReadonlySet<EventType> = new Set<EventType>([
  'device.registered',
  'device.updated',
  'device.removed',
  'device.moved',
  'device.state_changed',
  'discovery.approved',
]);

export function createEventsModule(deps: ModuleDeps, opts: EventsOptions = {}): EventsModule {
  const { repos, bus, clock, ids, log, config } = deps;

  const access = createAccess(repos);
  /**
   * Drops ids of groups the caller can't see from a move event's payload (ADR-0015). Only for
   * devices seen through a grant: a network's admins see the whole of its history.
   */
  const hideGroups = (
    e: EventRecord,
    devices: ReadonlySet<string>,
    groups: ReadonlySet<string>,
  ): EventRecord => {
    if (e.type !== 'device.moved' || !devices.has(e.deviceId!)) return e;
    const payload = Object.fromEntries(
      Object.entries(e.payload).filter(([, v]) => typeof v !== 'string' || groups.has(v)),
    );
    return { ...e, payload };
  };

  /** deviceId → writable capability names. Capabilities never change after registration. */
  const writable = new Map<string, ReadonlySet<string>>();
  const ctx: MappingContext = {
    writableCapabilities(deviceId) {
      let set = writable.get(deviceId);
      if (!set) {
        const device = repos.devices.get(deviceId);
        if (!device) return undefined;
        set = new Set(device.capabilities.filter((c) => c.writable).map((c) => c.name));
        writable.set(deviceId, set);
      }
      return set;
    },
    reported: (deviceId) => repos.states.get(deviceId)?.reported,
  };

  const persist = (e: DomainEvent) => {
    try {
      const mapped = mapDomainEvent(e, ctx);
      if (e.type === 'device.deleted') writable.delete(e.deviceId);
      if (!mapped) return;
      const actorId = CAUSED_BY_PEOPLE.has(mapped.type) ? actingNow() : undefined;
      const user = actorId === undefined ? undefined : repos.users.get(actorId);
      // A removed device is gone from storage, so its event carries the network itself.
      repos.events.append(
        {
          id: ids.next('event'),
          ...(user ? { actor: { id: user.id, username: user.username } } : {}),
          ...mapped,
        },
        e.type === 'device.deleted' ? e.device.networkId : undefined,
      );
    } catch (err) {
      log.error({ err, eventType: e.type }, 'event log append failed');
    }
  };

  let unsubscribe: Unsubscribe | undefined = bus.subscribe(persist);
  const retention = createRetention({ repos, clock, log, config, ...opts.retention });

  return {
    name: 'events',
    runRetention: () => retention.runNow(),
    retentionIdle: () => retention.idle(),

    async start() {
      retention.start();
    },

    async stop() {
      unsubscribe?.();
      unsubscribe = undefined;
      await retention.stop();
    },

    routes: (scope) => {
      route(scope, 'listEvents', async (req) => {
        const q = req.query as {
          limit: number;
          before?: string;
          deviceId?: string;
          groupId?: string;
          type?: EventType;
          networkId?: string;
        };
        // ADR-0011: events of the group's *current* members (an unknown group matches nothing).
        const members =
          q.groupId !== undefined ? (repos.groups.get(q.groupId)?.deviceIds ?? []) : undefined;
        // ADR-0015: a network's admins get its events, members those of the devices they can see
        // now; events of no network are the hub owner's.
        const session = sessionOf(req);
        const granted = access.grantedDeviceIds(session);
        const page = repos.events.list({
          limit: q.limit,
          ...(q.before !== undefined ? { before: q.before } : {}),
          ...(q.deviceId !== undefined ? { deviceId: q.deviceId } : {}),
          ...(members !== undefined ? { deviceIds: members } : {}),
          ...(q.type !== undefined ? { type: q.type } : {}),
          ...(q.networkId !== undefined ? { networkId: q.networkId } : {}),
          // ADR-0020: decided before the query, so pages stay full and cursors name nothing hidden.
          visible: {
            networkIds: [...access.managedNetworkIds(session)],
            deviceIds: [...access.activityDeviceIds(session)],
            hub: access.isHubAdmin(session),
          },
        });
        const groups = access.visibleGroupIds(session);
        return { ...page, items: page.items.map((e) => hideGroups(e, granted, groups)) };
      });
    },
  };
}
