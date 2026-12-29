import { Buffer } from 'node:buffer';
import { isIPv4 } from 'node:net';

/** The 16 bytes of an IPv6 address as Node reports it (a zone id is ignored). */
function ipv6Bytes(address: string): Buffer {
  const text = address.split('%')[0] as string;
  const groups = (part: string): number[] =>
    part === ''
      ? []
      : part.split(':').flatMap((g) => {
          if (!isIPv4(g)) return [parseInt(g, 16)];
          const [a, b, c, d] = g.split('.').map(Number) as [number, number, number, number];
          return [(a << 8) | b, (c << 8) | d];
        });
  const [head = '', tail] = text.split('::');
  const before = groups(head);
  const after = tail === undefined ? [] : groups(tail);
  const zeros = new Array<number>(8 - before.length - after.length).fill(0);
  const bytes = Buffer.alloc(16);
  [...before, ...zeros, ...after].forEach((g, i) => bytes.writeUInt16BE(g, i * 2));
  return bytes;
}

const ipBytes = (address: string): Buffer =>
  isIPv4(address) ? Buffer.from(address.split('.').map(Number)) : ipv6Bytes(address);

/** The `peer` of the relay envelope: IP (4 or 16 bytes) ‖ port u16. Opaque to the hub. */
export function peerBytes(address: string, port: number): Buffer {
  const p = Buffer.alloc(2);
  p.writeUInt16BE(port);
  return Buffer.concat([ipBytes(address), p]);
}

/** What the per-source rate limit counts: an IPv4 address, or an IPv6 /64. */
export function sourceKey(address: string): string {
  return isIPv4(address) ? address : ipv6Bytes(address).toString('hex', 0, 8);
}
