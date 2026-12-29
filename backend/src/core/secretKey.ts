/**
 * The hub's secret key (ADR-0013): NEXUS_SECRET_KEY, or `<dataDir>/secret.key` (0600), made on
 * first use. Device keys are encrypted under it, and the key that MACs access codes is derived from
 * it (ADR-0016).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Logger } from './logger.js';

export const SECRET_KEY_FILE = 'secret.key';
export const KEY_BYTES = 32;

/**
 * 32 bytes as base64url, or as standard base64 (what a host's "generate" button gives). The error
 * never includes the value.
 */
export function parseSecretKey(value: string, name: string): Buffer {
  const text = value.trim();
  const key = Buffer.from(text, 'base64'); // reads both alphabets
  if (!/^([A-Za-z0-9_-]{43}|[A-Za-z0-9+/]{43})=?$/.test(text) || key.length !== KEY_BYTES)
    throw new Error(`${name} must be 32 bytes, base64url`);
  return key;
}

export interface MasterKey {
  /** The key, or undefined if there is none yet and `create` is false. */
  get(create: boolean): Buffer | undefined;
}

export function createMasterKey(opts: {
  /** NEXUS_SECRET_KEY, if set. A malformed value fails here, at startup. */
  envValue?: string;
  dataDir: string;
  log: Logger;
}): MasterKey {
  let key = opts.envValue ? parseSecretKey(opts.envValue, 'NEXUS_SECRET_KEY') : undefined;
  const file = path.join(opts.dataDir, SECRET_KEY_FILE);

  const read = (): Buffer | undefined => {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw err;
    }
    if (process.platform !== 'win32' && (fs.statSync(file).mode & 0o077) !== 0) {
      opts.log.warn({ file }, 'secret key file was readable by others; tightening to 0600');
      fs.chmodSync(file, 0o600);
    }
    return parseSecretKey(text, file);
  };

  return {
    get(create) {
      key ??= read();
      if (!key && create) {
        fs.mkdirSync(opts.dataDir, { recursive: true });
        // 'wx': never overwrite a key that appeared meanwhile.
        fs.writeFileSync(file, `${randomBytes(KEY_BYTES).toString('base64url')}\n`, {
          mode: 0o600,
          flag: 'wx',
        });
        opts.log.info({ file }, 'generated the hub secret key; back it up with the database');
        key = read();
      }
      return key;
    },
  };
}
