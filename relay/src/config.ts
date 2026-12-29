import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { HUB_ID_BYTES, RELAY_SECRET_BYTES } from '@nexus/udp-protocol';

export const DEFAULT_PORT = 5685;
export const MAX_HUBS = 1000;

export interface HubCredential {
  /** 32 lowercase hex characters. */
  hubId: string;
  secret: Uint8Array;
}

export interface Config {
  host: string;
  port: number;
  hubs: HubCredential[];
  /** 0 disables the status line. */
  statsSeconds: number;
}

const HUB_ID = new RegExp(`^[0-9a-fA-F]{${HUB_ID_BYTES * 2}}$`);
const SECRET = /^[A-Za-z0-9_-]{43}=?$/;

/** `where` names the entry. Error messages never repeat its content: it holds a secret. */
function credential(hubId: string, secret: string, where: string): HubCredential {
  if (!HUB_ID.test(hubId)) throw new Error(`${where}: hubId must be 32 hex characters`);
  const bytes = Buffer.from(secret, 'base64url');
  if (!SECRET.test(secret) || bytes.length !== RELAY_SECRET_BYTES) {
    throw new Error(`${where}: secret must be 32 bytes in base64url`);
  }
  return { hubId: hubId.toLowerCase(), secret: bytes };
}

/** `hubId:secret[,hubId:secret…]` (RELAY_HUBS). */
export function parseHubList(value: string): HubCredential[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry, i) => {
      const parts = entry.split(':');
      const where = `RELAY_HUBS entry ${i + 1}`;
      if (parts.length !== 2) throw new Error(`${where}: expected hubId:secret`);
      return credential(parts[0] as string, parts[1] as string, where);
    });
}

/** One `hubId secret` per line; blank lines and `#` comments are ignored (RELAY_HUBS_FILE). */
export function parseHubFile(text: string): HubCredential[] {
  return text.split('\n').flatMap((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return [];
    const parts = line.split(/\s+/);
    const where = `RELAY_HUBS_FILE line ${i + 1}`;
    if (parts.length !== 2) throw new Error(`${where}: expected "hubId secret"`);
    return [credential(parts[0] as string, parts[1] as string, where)];
  });
}

function integer(value: string | undefined, fallback: number, name: string, max: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || n > max) throw new Error(`${name}: expected 0-${max}`);
  return n;
}

export function loadConfig(
  env: Record<string, string | undefined>,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): Config {
  const hubs = [
    ...parseHubList(env.RELAY_HUBS ?? ''),
    ...(env.RELAY_HUBS_FILE ? parseHubFile(readFile(env.RELAY_HUBS_FILE)) : []),
  ];
  if (hubs.length === 0) throw new Error('no hubs configured: set RELAY_HUBS or RELAY_HUBS_FILE');
  if (hubs.length > MAX_HUBS) throw new Error(`too many hubs (at most ${MAX_HUBS})`);
  if (new Set(hubs.map((h) => h.hubId)).size !== hubs.length) {
    throw new Error('a hubId is configured twice');
  }
  return {
    host: env.RELAY_HOST || '0.0.0.0',
    port: integer(env.RELAY_PORT, DEFAULT_PORT, 'RELAY_PORT', 65_535),
    hubs,
    statsSeconds: integer(env.RELAY_STATS_SECONDS, 60, 'RELAY_STATS_SECONDS', 86_400),
  };
}
