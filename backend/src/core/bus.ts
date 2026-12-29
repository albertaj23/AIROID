import type {
  AdapterType,
  CommandRecord,
  ConnectionStatus,
  Device,
  DeviceState,
  Group,
} from '@nexus/contracts';
import type { Logger } from './logger.js';

/**
 * In-process domain events (EXECUTION_PLAN §4.1). Modules publish; the event manager persists them
 * and the WebSocket hub fans them out. Payloads are contract types so the hub only re-wraps them.
 */
export type DomainEvent =
  | { type: 'device.created'; device: Device; at: string }
  | { type: 'device.changed'; device: Device; at: string }
  | { type: 'device.deleted'; deviceId: string; device: Device; at: string }
  | { type: 'device.state'; state: DeviceState; changed: string[]; at: string }
  | {
      type: 'device.status';
      deviceId: string;
      status: ConnectionStatus;
      version: number;
      at: string;
    }
  | { type: 'group.changed'; groupId: string; group?: Group; deleted: boolean; at: string }
  /** A device's group changed (ADR-0011: groups are exclusive). Either side may be absent. */
  | { type: 'device.moved'; deviceId: string; fromGroupId?: string; toGroupId?: string; at: string }
  | { type: 'command.completed'; command: CommandRecord; at: string }
  | {
      type: 'connection.failure';
      deviceId?: string;
      adapter: AdapterType;
      message: string;
      at: string;
    }
  | { type: 'discovery.approved'; candidateId: string; deviceId: string; at: string }
  | { type: 'server.started'; bootId: string; version: string; at: string }
  /** A session ended in this process (logout). The WS hub closes its sockets at once (CCR-BE-008-1). */
  /**
   * ADR-0015: what these accounts may see changed (user groups, grants or role). Omitted userIds
   * = anyone. The WS hub recomputes visibility and sends `access.changed`.
   */
  | { type: 'access.updated'; userIds?: string[]; at: string }
  | { type: 'session.revoked'; sessionId: string; at: string }
  /** Network manager (BE-010): LAN URLs or health changed. The WS hub sends it as `server:status`. */
  | {
      type: 'server.status';
      status: 'ok' | 'degraded' | 'shutting_down';
      urls: string[];
      at: string;
    };

export type DomainEventType = DomainEvent['type'];
export type DomainEventOf<T extends DomainEventType> = Extract<DomainEvent, { type: T }>;
export type Unsubscribe = () => void;

export interface EventBus {
  publish(event: DomainEvent): void;
  /** All events, in publish order. */
  subscribe(handler: (event: DomainEvent) => void): Unsubscribe;
  on<T extends DomainEventType>(type: T, handler: (event: DomainEventOf<T>) => void): Unsubscribe;
}

/**
 * Synchronous bus: handlers run in subscription order inside publish(), so subscribers see events
 * in exactly the order state changed. A throwing handler is logged and never blocks the others.
 */
export class InProcessEventBus implements EventBus {
  private handlers = new Set<(e: DomainEvent) => void>();
  constructor(private readonly log?: Logger) {}

  publish(event: DomainEvent): void {
    for (const h of [...this.handlers]) {
      try {
        h(event);
      } catch (err) {
        this.log?.error({ err, eventType: event.type }, 'event handler failed');
      }
    }
  }
  subscribe(handler: (event: DomainEvent) => void): Unsubscribe {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }
  on<T extends DomainEventType>(type: T, handler: (event: DomainEventOf<T>) => void): Unsubscribe {
    return this.subscribe((e) => {
      if (e.type === type) handler(e as DomainEventOf<T>);
    });
  }
}
