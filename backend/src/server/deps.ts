/**
 * Module wiring conventions (Wave 2). Coordinator-owned.
 *
 * Every module folder exports from its index.ts a factory:
 *   export function create<Name>Module(deps: ModuleDeps, collaborators?: {...}): NexusModule & {...services}
 * The composition root (app.ts) builds modules, passes collaborators between them, registers
 * `routes` inside the authenticated scope (or the public scope for health/login), and calls
 * start()/stop() on boot/shutdown. Modules never import app.ts and never register auth themselves.
 */
import type { FastifyInstance } from 'fastify';
import type { AdapterType, CreateDeviceRequest, Device } from '@nexus/contracts';
import type { Clock } from '../core/clock.js';
import type { EventBus } from '../core/bus.js';
import type { IdGen } from '../core/ids.js';
import type { Logger } from '../core/logger.js';
import type { Repositories } from '../core/repositories.js';
import type { Rng } from '../core/rng.js';
import type { NexusConfig } from './config.js';

export interface ModuleDeps {
  repos: Repositories;
  bus: EventBus;
  clock: Clock;
  ids: IdGen;
  rng: Rng;
  log: Logger;
  config: NexusConfig;
}

/** Registers a module's routes on a Fastify scope (auth already applied by the composition root). */
export type RoutePlugin = (scope: FastifyInstance) => void | Promise<void>;

export interface NexusModule {
  readonly name: string;
  routes?: RoutePlugin;
  /** Public (unauthenticated) routes — only auth (login) and server (health) use this. */
  publicRoutes?: RoutePlugin;
  start?(): Promise<void>;
  stop?(): Promise<void>;
}

// ---- cross-module seams (owned here so two agents never depend on each other's internals) ----

/** Implemented by the devices module (BE-003); used by discovery approve (BE-007). */
export interface DeviceRegistrar {
  /** Same validation and side effects as POST /devices; throws NexusError. */
  register(request: CreateDeviceRequest): Device;
}

/** Implemented by the protocol module (BE-005); used by devices (BE-003) to reject unavailable adapters. */
export interface AdapterAvailability {
  isAvailable(type: AdapterType): boolean;
}
