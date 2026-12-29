/**
 * @nexus/contracts — single source of truth for the Nexus API (ADR-0002).
 * Conventions:
 *  - Optional fields are omitted, never null.
 *  - Request bodies are strict (unknown keys rejected); response objects tolerate extra keys,
 *    so clients keep working when the server adds fields.
 *  - Timestamps are ISO-8601 UTC with milliseconds. Ids are prefixed ULIDs.
 */
export const CONTRACT_VERSION = '2.4.0';

export * from './registry.js';
export * from './common.js';
export * from './error.js';
export * from './capability.js';
export * from './state.js';
export * from './device.js';
export * from './udp.js';
export * from './network.js';
export * from './codes.js';
export * from './bridge.js';
export * from './command.js';
export * from './auth.js';
export * from './access.js';
export * from './group.js';
export * from './discovery.js';
export * from './event.js';
export * from './server.js';
export * from './simulator.js';
export * from './ws.js';
export * from './api.js';
