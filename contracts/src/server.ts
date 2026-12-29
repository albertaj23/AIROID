import { z } from 'zod';
import { BootId, Timestamp } from './common.js';
import { named } from './registry.js';
import { ServerUdpInfo } from './udp.js';

export const HealthResponse = named(
  'HealthResponse',
  z.object({
    status: z.literal('ok'),
    version: z.string(),
    uptimeSeconds: z.number().nonnegative(),
  }),
);
export type HealthResponse = z.infer<typeof HealthResponse>;

/** GET /server/info — used for connectivity display and network setup (FR-UI-07, SRS §8). */
export const ServerInfo = named(
  'ServerInfo',
  z.object({
    name: z.literal('nexus'),
    version: z.string(),
    protocolVersion: z.number().int().positive(),
    bootId: BootId,
    startedAt: Timestamp,
    lan: z.boolean(),
    /** URLs clients can use to reach this hub, e.g. http://192.168.1.20:3000 */
    urls: z.array(z.string().url()),
    mdns: z.boolean(),
    /** Sent to admins only, and only when the UDP listener or a relay is configured (ADR-0013). */
    udp: ServerUdpInfo.optional(),
  }),
);
export type ServerInfo = z.infer<typeof ServerInfo>;
