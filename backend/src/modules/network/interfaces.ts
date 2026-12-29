/**
 * LAN address selection (BE-010, SRS §8.1, owner review on the BE-010 card).
 *
 * The URLs shown in `/server/info`, in the startup printout and in the pairing QR code use only
 * private IPv4 addresses (RFC 1918) on real interfaces. Loopback, link-local (169.254/16) and
 * virtual interfaces (VPN tunnels, VM and container networks, Apple peer-to-peer links) are
 * excluded, because a phone on the same Wi-Fi or hotspot can't reach them. Wi-Fi/Ethernet (`en*`)
 * come first.
 *
 * macOS `bridge*` is the exception (Wave 4 carry-over): when the Mac shares its connection
 * (Internet Sharing, i.e. the phone joins the Mac's hotspot), the phone is on `bridge100`
 * (192.168.2.0/24 by default) and that is the only address it can reach. Apple's virtualization
 * framework also uses `bridge100`, but on 192.168.64.0/24 by default; those addresses are skipped.
 * Bridge addresses are listed last, after every other real interface.
 */
import os from 'node:os';

/** Same shape as `os.networkInterfaces()`; injected so the filter is tested with fixture tables. */
export type InterfaceTable = Partial<Record<string, os.NetworkInterfaceInfo[] | undefined>>;
export type InterfaceSource = () => InterfaceTable;

export const systemInterfaces: InterfaceSource = () => os.networkInterfaces();

export interface LanAddress {
  iface: string;
  address: string;
}

/**
 * Interface name prefixes that are never offered to clients. The first group is the owner's list;
 * the rest are the same kind of virtual interface under other names (Linux Docker/libvirt bridges,
 * WireGuard, Tailscale, ZeroTier).
 */
export const EXCLUDED_INTERFACE_PREFIXES = [
  'lo',
  'utun',
  'ipsec',
  'ppp',
  'tun',
  'tap',
  'vmnet',
  'vboxnet',
  'docker',
  'veth',
  'llw',
  'awdl',
  'anpi',
  'br-',
  'virbr',
  'wg',
  'tailscale',
  'zt',
] as const;

export function isExcludedInterface(name: string): boolean {
  const n = name.toLowerCase();
  return EXCLUDED_INTERFACE_PREFIXES.some((p) => n.startsWith(p));
}

function octets(address: string): number[] | undefined {
  const parts = address.split('.');
  if (parts.length !== 4) return undefined;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((x) => x >= 0 && x <= 255) ? nums : undefined;
}

/** RFC 1918 private ranges: 10/8, 172.16/12, 192.168/16. Loopback and 169.254/16 are not private. */
export function isPrivateIPv4(address: string): boolean {
  const o = octets(address);
  if (!o) return false;
  const [a, b] = o as [number, number, number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

const isIPv4 = (info: os.NetworkInterfaceInfo) =>
  info.family === 'IPv4' || (info.family as unknown) === 4;

const isMacBridge = (iface: string) => iface.toLowerCase().startsWith('bridge');
const rank = (iface: string) =>
  iface.toLowerCase().startsWith('en') ? 0 : isMacBridge(iface) ? 2 : 1;
/** Apple virtualization's default shared network (UTM, Docker Desktop VMs): not reachable by phones. */
const isAppleVmSubnet = (address: string) => address.startsWith('192.168.64.');

/**
 * Private IPv4 addresses on real interfaces: `en*` first, then other real interfaces, then macOS
 * Internet Sharing bridges; by interface name within a group (en0 < en1 < en10).
 */
export function lanAddresses(table: InterfaceTable): LanAddress[] {
  const names = Object.keys(table)
    .filter((n) => !isExcludedInterface(n))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true }));
  const seen = new Set<string>();
  const out: LanAddress[] = [];
  for (const iface of names) {
    for (const info of table[iface] ?? []) {
      if (!isIPv4(info) || info.internal || !isPrivateIPv4(info.address)) continue;
      if (isMacBridge(iface) && isAppleVmSubnet(info.address)) continue;
      if (seen.has(info.address)) continue;
      seen.add(info.address);
      out.push({ iface, address: info.address });
    }
  }
  return out;
}

/** `http://<ip>:<port>` for every LAN address, in the order of {@link lanAddresses}. */
export function lanUrls(table: InterfaceTable, port: number): string[] {
  return lanAddresses(table).map((a) => `http://${a.address}:${port}`);
}
