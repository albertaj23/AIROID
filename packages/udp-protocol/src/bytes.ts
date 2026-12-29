import { Buffer } from 'node:buffer';

/** A Buffer view of the same memory (no copy). */
export function view(bytes: Uint8Array): Buffer {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function u64(value: bigint): Buffer {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
}

/** Throws on a caller's mistake (never used to check received data). */
export function assertLength(bytes: Uint8Array, length: number, name: string): void {
  if (bytes.byteLength !== length) throw new RangeError(`${name} must be ${length} bytes`);
}
