/** Real devices over UDP (ADR-0013): provisioning, keys and how a device reaches the hub. */
import { z } from 'zod';
import { DisplayName, NetworkId } from './common.js';
import { Device, DeviceType } from './device.js';
import { named } from './registry.js';

/** How a provisioned device reaches the hub. */
export const UdpVia = named('UdpVia', z.enum(['direct', 'relay']));
export type UdpVia = z.infer<typeof UdpVia>;

const endpoint = {
  /** IP address or host name. */
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535),
};
/** 16 bytes, hex: names the hub at the relay. Not a secret. */
const hubId = z.string().regex(/^[0-9a-f]{32}$/);

export const UdpEndpoint = named('UdpEndpoint', z.object(endpoint));
export type UdpEndpoint = z.infer<typeof UdpEndpoint>;

export const UdpRelayEndpoint = named('UdpRelayEndpoint', z.object({ ...endpoint, hubId }));
export type UdpRelayEndpoint = z.infer<typeof UdpRelayEndpoint>;

/** What to configure on the device, apart from its id and key. */
export const UdpConnect = named(
  'UdpConnect',
  z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('direct'), ...endpoint }),
    z.object({ mode: z.literal('relay'), ...endpoint, hubId }),
  ]),
);
export type UdpConnect = z.infer<typeof UdpConnect>;

/** GET /server/info `udp` (network admins only): what the hub has enabled. No secrets. */
export const ServerUdpInfo = named(
  'ServerUdpInfo',
  z.object({
    direct: UdpEndpoint.optional(),
    relay: UdpRelayEndpoint.optional(),
    /**
     * A relay never acknowledges a registration: `registering` until device traffic arrives
     * through it (and again after a silence), `active` while it does.
     */
    relayStatus: z.enum(['registering', 'active']).optional(),
  }),
);
export type ServerUdpInfo = z.infer<typeof ServerUdpInfo>;

/** POST /devices/udp/provision (admin). Capabilities come from the device's first `hello`. */
export const ProvisionUdpDeviceRequest = named(
  'ProvisionUdpDeviceRequest',
  z.strictObject({
    name: DisplayName,
    type: DeviceType,
    via: UdpVia,
    /** Left out: the only network the caller administers (400 when there are several). */
    networkId: NetworkId.optional(),
  }),
);
export type ProvisionUdpDeviceRequest = z.infer<typeof ProvisionUdpDeviceRequest>;

/** Answer to provision and rotate-key. `key` is shown once and never returned again. */
export const UdpDeviceCredentials = named(
  'UdpDeviceCredentials',
  z.object({
    device: Device,
    /** The device's 32-byte pre-shared key, base64url. */
    key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    connect: UdpConnect,
  }),
);
export type UdpDeviceCredentials = z.infer<typeof UdpDeviceCredentials>;
