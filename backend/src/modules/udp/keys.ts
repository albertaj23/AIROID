/**
 * Device keys at rest (ADR-0013): each 32-byte pre-shared key is encrypted with AES-256-GCM under
 * the hub's secret key (core/secretKey), with the device id as additional data (a row can't be
 * moved to another device).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Clock } from '../../core/clock.js';
import type { Logger } from '../../core/logger.js';
import type { Repositories } from '../../core/repositories.js';
import { KEY_BYTES, type MasterKey } from '../../core/secretKey.js';

export {
  SECRET_KEY_FILE,
  createMasterKey,
  parseSecretKey,
  type MasterKey,
} from '../../core/secretKey.js';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const aad = (deviceId: string) => Buffer.from(`nexus/udp-key/1\0${deviceId}`);

export interface UdpKeyStore {
  /** A new key for the device, replacing any earlier one. Returns it base64url, once. */
  issue(deviceId: string): string;
  /** False if there was no active key. */
  revoke(deviceId: string): boolean;
  /** The active key; undefined for unknown, revoked or undecryptable. */
  lookup(deviceId: string): Uint8Array | undefined;
  /** Makes sure the master key exists and is usable, before anything is registered. */
  ensureReady(): void;
}

export function createUdpKeyStore(deps: {
  repos: Pick<Repositories, 'udpKeys'>;
  master: MasterKey;
  clock: Clock;
  log: Logger;
}): UdpKeyStore {
  const { repos, master, clock, log } = deps;
  const warned = new Set<string>();
  const masterKey = () => master.get(true)!;

  return {
    ensureReady: () => void masterKey(),
    issue(deviceId) {
      const psk = randomBytes(KEY_BYTES);
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv('aes-256-gcm', masterKey(), nonce);
      cipher.setAAD(aad(deviceId));
      const sealed = Buffer.concat([cipher.update(psk), cipher.final(), cipher.getAuthTag()]);
      const before = repos.udpKeys.get(deviceId);
      const at = clock.nowIso();
      repos.udpKeys.put({
        deviceId,
        ciphertext: sealed.toString('base64'),
        nonce: nonce.toString('base64'),
        createdAt: before?.createdAt ?? at,
        ...(before ? { rotatedAt: at } : {}),
      });
      warned.delete(deviceId);
      return psk.toString('base64url');
    },
    revoke: (deviceId) => repos.udpKeys.revoke(deviceId, clock.nowIso()),
    lookup(deviceId) {
      const record = repos.udpKeys.get(deviceId);
      if (!record || record.revokedAt) return undefined;
      try {
        const key = master.get(false);
        if (!key) throw new Error('no master key');
        const sealed = Buffer.from(record.ciphertext, 'base64');
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(record.nonce, 'base64'), {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(aad(deviceId));
        decipher.setAuthTag(sealed.subarray(-TAG_BYTES));
        return Buffer.concat([decipher.update(sealed.subarray(0, -TAG_BYTES)), decipher.final()]);
      } catch {
        if (!warned.has(deviceId)) {
          warned.add(deviceId);
          log.warn({ deviceId }, 'device key cannot be decrypted; was the hub secret key changed?');
        }
        return undefined;
      }
    },
  };
}
