/**
 * Domain event → realtime message mapping (BE-008, ADR-0004, contracts/src/ws.ts).
 *
 * | domain event      | ws type          | data keys                          | scope          |
 * |-------------------|------------------|------------------------------------|----------------|
 * | device.created    | device:created   | device                             | device.id      |
 * | device.changed    | device:changed   | device                             | device.id      |
 * | device.deleted    | device:deleted   | deviceId                           | deviceId       |
 * | device.state      | device:updated   | state, changed                     | state.deviceId |
 * | device.status     | device:status    | deviceId, status, version          | deviceId       |
 * | group.changed     | group:changed    | groupId, group?, deleted           | every subscriber |
 * | command.completed | command:result   | command                            | command.deviceId |
 * | server.status     | server:status    | status, urls                       | every connection |
 *
 * `connection.failure`, `discovery.approved` and `server.started` have no realtime message.
 */
import type { ServerMessage } from '@nexus/contracts';
import type { DomainEvent } from '../core/bus.js';

type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
/** A server message before the per-connection envelope fields are added. */
export type OutgoingBody = {
  [T in ServerMessage['type']]: { type: T; data: MessageOf<T>['data'] };
}[ServerMessage['type']];

export interface Outgoing {
  body: OutgoingBody;
  /**
   * Device the message is about, for `client:subscribe {deviceIds}` filters. `undefined` = not
   * device-scoped (group:changed): every subscribed connection gets it.
   */
  deviceId?: string;
  /** Sent even to connections that have not subscribed yet (server:status). */
  always?: boolean;
}

/** Maps a domain event to its realtime message, or undefined when it has none. */
export function toOutgoing(e: DomainEvent): Outgoing | undefined {
  switch (e.type) {
    case 'device.created':
      return {
        body: { type: 'device:created', data: { device: e.device } },
        deviceId: e.device.id,
      };
    case 'device.changed':
      return {
        body: { type: 'device:changed', data: { device: e.device } },
        deviceId: e.device.id,
      };
    case 'device.deleted':
      return {
        body: { type: 'device:deleted', data: { deviceId: e.deviceId } },
        deviceId: e.deviceId,
      };
    case 'device.state':
      return {
        body: { type: 'device:updated', data: { state: e.state, changed: e.changed } },
        deviceId: e.state.deviceId,
      };
    case 'device.status':
      return {
        body: {
          type: 'device:status',
          data: { deviceId: e.deviceId, status: e.status, version: e.version },
        },
        deviceId: e.deviceId,
      };
    case 'group.changed':
      return {
        body: {
          type: 'group:changed',
          data: {
            groupId: e.groupId,
            ...(e.group ? { group: e.group } : {}),
            deleted: e.deleted,
          },
        },
      };
    case 'command.completed':
      return {
        body: { type: 'command:result', data: { command: e.command } },
        deviceId: e.command.deviceId,
      };
    case 'server.status':
      return {
        body: { type: 'server:status', data: { status: e.status, urls: e.urls } },
        always: true,
      };
    default:
      return undefined;
  }
}

/**
 * Hub-wide ordering guard (FR-RT-05): never send an older (or the same) device version after a
 * newer one. Tracked per field group as the clients do (ADR-0004 addendum CCR-WEB-001-1):
 * state version, status version, and metadata `rev`. After `device:deleted` nothing more about
 * that device's state, status or metadata is sent (ids are never reused).
 */
export class VersionGuard {
  private state = new Map<string, number>();
  private status = new Map<string, number>();
  private rev = new Map<string, number>();
  private deleted = new Set<string>();

  /** True when the event may be sent; records its version. */
  admit(e: DomainEvent): boolean {
    switch (e.type) {
      case 'device.state':
        return this.bump(this.state, e.state.deviceId, e.state.version);
      case 'device.status':
        return this.bump(this.status, e.deviceId, e.version);
      case 'device.created':
      case 'device.changed':
        return this.bump(this.rev, e.device.id, e.device.rev);
      case 'device.deleted': {
        if (this.deleted.has(e.deviceId)) return false;
        this.deleted.add(e.deviceId);
        this.state.delete(e.deviceId);
        this.status.delete(e.deviceId);
        this.rev.delete(e.deviceId);
        return true;
      }
      default:
        return true;
    }
  }

  private bump(map: Map<string, number>, deviceId: string, version: number): boolean {
    if (this.deleted.has(deviceId)) return false;
    const held = map.get(deviceId);
    if (held !== undefined && version <= held) return false;
    map.set(deviceId, version);
    return true;
  }
}
