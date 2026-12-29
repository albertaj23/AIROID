/**
 * Real devices over UDP (ADR-0013): what a freshly provisioned device has to be told.
 * Nothing here keeps or logs the key: every function only formats what it is given.
 */
import type { DeviceType, UdpConnect, UdpDeviceCredentials } from '@nexus/contracts';
import { isApiError } from '../api/errors';

/** An IPv6 address is bracketed, so that the colons around it stay unambiguous. */
const hostText = (host: string) => (host.includes(':') ? `[${host}]` : host);

export const endpointText = (e: { host: string; port: number }) => `${hostText(e.host)}:${e.port}`;

/**
 * The compact provisioning string of the QR code:
 * `nxu1:<deviceId>:<key>:<mode>:<host>:<port>[:<hubId>]`. `mode` is `direct` or `relay`, `hubId`
 * is present for `relay` only, and an IPv6 host is written in square brackets.
 */
export const PROVISIONING_FORMAT = 'nxu1:<deviceId>:<key>:<mode>:<host>:<port>[:<hubId>]';

export function provisioningString({ device, key, connect }: UdpDeviceCredentials): string {
  const parts = ['nxu1', device.id, key, connect.mode, hostText(connect.host), connect.port];
  if (connect.mode === 'relay') parts.push(connect.hubId);
  return parts.join(':');
}

const targetArgs = (c: UdpConnect) =>
  c.mode === 'direct'
    ? `--hub ${endpointText(c)}`
    : `--relay ${endpointText(c)} --hub-id ${c.hubId}`;

const NODE_PROFILES: Partial<Record<DeviceType, string>> = {
  light: 'light',
  plug: 'plug',
  switch: 'plug',
  sensor: 'sensor',
  thermostat: 'devices/node/profiles/thermostat.json',
};

/** The reference Node client, from the repository root. */
export function nodeCommand({ device, key, connect }: UdpDeviceCredentials): string {
  const profile = NODE_PROFILES[device.type] ?? 'light';
  return `NEXUS_DEVICE_KEY=${key} node devices/node/dist/cli.js --id ${device.id} ${targetArgs(connect)} --profile ${profile}`;
}

/** The Python example (an emulated light), from `devices/python`. */
export function pythonCommand({ device, key, connect }: UdpDeviceCredentials): string {
  return `NEXUS_DEVICE_KEY=${key} .venv/bin/python examples/light.py --id ${device.id} ${targetArgs(connect)}`;
}

/** The hub's answers to provision, rotate and revoke, in words that say what to do. */
export function udpErrorMessage(e: unknown): string {
  if (isApiError(e)) {
    if (e.code === 'ADAPTER_UNAVAILABLE') {
      if (e.details?.via === 'direct')
        return 'Direct connections are turned off on this hub. Set NEXUS_UDP=1 and restart the hub.';
      if (e.details?.via === 'relay')
        return 'No relay is set up on this hub. Set NEXUS_RELAY_URL, NEXUS_RELAY_HUB_ID and NEXUS_RELAY_SECRET and restart the hub.';
      return 'This is not a real (UDP) device, so it has no key to change.';
    }
    if (e.code === 'NOT_FOUND') return 'That device no longer exists on the hub.';
    if (e.code === 'FORBIDDEN') return 'Only an admin can manage real devices.';
  }
  return e instanceof Error && e.message ? e.message : 'Something went wrong';
}
