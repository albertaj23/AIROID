import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, hkdfSync } from 'node:crypto';
import { assertLength, u64 } from './bytes.js';
import {
  HKDF_INFO_PREFIX,
  IV_PREFIX_BYTES,
  KEY_BYTES,
  PSK_BYTES,
  RANDOM_BYTES,
  TAG_BYTES,
} from './constants.js';

export interface DirectionKeys {
  key: Uint8Array;
  ivPrefix: Uint8Array;
}
export interface SessionKeys {
  c2s: DirectionKeys;
  s2c: DirectionKeys;
}

export const OKM_BYTES = 2 * KEY_BYTES + 2 * IV_PREFIX_BYTES;

export function hkdfInfo(deviceId: string): Uint8Array {
  return Buffer.from(HKDF_INFO_PREFIX + deviceId, 'latin1');
}

export function deriveSessionKeys(
  psk: Uint8Array,
  clientRandom: Uint8Array,
  serverRandom: Uint8Array,
  deviceId: string,
): SessionKeys {
  assertLength(psk, PSK_BYTES, 'psk');
  assertLength(clientRandom, RANDOM_BYTES, 'clientRandom');
  assertLength(serverRandom, RANDOM_BYTES, 'serverRandom');
  const salt = Buffer.concat([clientRandom, serverRandom]);
  const okm = Buffer.from(hkdfSync('sha256', psk, salt, hkdfInfo(deviceId), OKM_BYTES));
  const ivAt = 2 * KEY_BYTES;
  return {
    c2s: {
      key: okm.subarray(0, KEY_BYTES),
      ivPrefix: okm.subarray(ivAt, ivAt + IV_PREFIX_BYTES),
    },
    s2c: {
      key: okm.subarray(KEY_BYTES, ivAt),
      ivPrefix: okm.subarray(ivAt + IV_PREFIX_BYTES),
    },
  };
}

export function buildNonce(ivPrefix: Uint8Array, counter: bigint): Uint8Array {
  assertLength(ivPrefix, IV_PREFIX_BYTES, 'ivPrefix');
  return Buffer.concat([ivPrefix, u64(counter)]);
}

/** ChaCha20-Poly1305; returns ciphertext ‖ tag. */
export function aeadSeal(
  keys: DirectionKeys,
  counter: bigint,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array {
  const cipher = createCipheriv('chacha20-poly1305', keys.key, buildNonce(keys.ivPrefix, counter), {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(aad, { plaintextLength: plaintext.byteLength });
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

/** Returns null when authentication fails. */
export function aeadOpen(
  keys: DirectionKeys,
  counter: bigint,
  aad: Uint8Array,
  sealed: Uint8Array,
): Uint8Array | null {
  if (sealed.byteLength < TAG_BYTES) return null;
  const length = sealed.byteLength - TAG_BYTES;
  const decipher = createDecipheriv(
    'chacha20-poly1305',
    keys.key,
    buildNonce(keys.ivPrefix, counter),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(aad, { plaintextLength: length });
  decipher.setAuthTag(sealed.subarray(length));
  const plaintext = decipher.update(sealed.subarray(0, length));
  try {
    decipher.final();
  } catch {
    return null;
  }
  return plaintext;
}
