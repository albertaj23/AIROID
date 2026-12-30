import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface NexusConfig {
  host: string;
  port: number;
  lan: boolean;
  /** Set: /.well-known/assetlinks.json names the Android app with these certificates. */
  androidCerts?: string[];
  dataDir: string;
  logLevel: string;
  webDistDir: string;
  /** Adapter must answer a command within this time (ADR-0005). */
  commandTimeoutMs: number;
  /** POST /commands waits this long for the result before answering 202 pending. */
  commandWaitMs: number;
  /** WebSocket heartbeat announced in server:hello (BE-008, ADR-0004). */
  wsHeartbeatMs: number;
  /** Largest incoming WebSocket frame; bigger frames close the socket with 1009 (BE-008). */
  wsMaxPayloadBytes: number;
  /** Retention (BE-009): events and final commands older than this are pruned. */
  eventRetentionDays: number;
  /** Retention (BE-009): only the newest this-many events are kept. */
  eventRetentionMaxRows: number;
  /** Retention (BE-009): pruning runs at startup and then on this interval, never inline on writes. */
  retentionIntervalMs: number;
  /** NEXUS_SIGNUP (ADR-0016): anyone who can reach the hub may make an account. */
  signup: boolean;
  /** NEXUS_MAX_ACCOUNTS: sign-up is refused from this many accounts on. */
  maxAccounts: number;
  /** Sign-up needs an email address (WAVE8_PLAN §5.2). Off here; hosted mode turns it on. */
  emailRequired: boolean;
  /** An ID token posted by a client must carry the hub's nonce. Off here; hosted mode turns it on. */
  googleNonceRequired: boolean;
  /** Real devices (ADR-0013). Absent unless the UDP listener or a relay is configured. */
  udp?: UdpConfig;
  /** NEXUS_HOSTED (ADR-0018): the hub is on the internet, behind the host's HTTPS proxy. */
  hosted?: HostedConfig;
}

export interface HostedConfig {
  /** NEXUS_PUBLIC_URL as an origin, without a trailing slash. */
  publicUrl: string;
  /** What a `Host` header must say (a default port left out). */
  publicHost: string;
  /** What an `Origin` header must say. */
  origin: string;
  /** NEXUS_SETUP_CODE without spaces and hyphens, lower-cased. Secret: never log this object. */
  setupCode?: string;
}

export interface UdpConfig {
  /** Direct listener, bound to `host` above. Port 0 picks a free port (tests). */
  direct?: { port: number; publicHost?: string };
  /** Secret: never log this object. */
  relay?: { host: string; port: number; hubId: string; secret: string };
  /** A device silent for this long is offline (three missed heartbeats). */
  offlineAfterMs: number;
}

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root: src/server or dist/server -> ../../.. */
export const REPO_ROOT = path.resolve(here, '..', '..', '..');

/**
 * Loads `<repo>/.env` (or `NEXUS_ENV_FILE`) into process.env if the file exists. Variables that
 * are already set win over the file. Call it once, from an entry point, before loadConfig().
 * Returns the file that was loaded, if any.
 */
export function loadDotEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = env.NEXUS_ENV_FILE ? path.resolve(env.NEXUS_ENV_FILE) : path.join(REPO_ROOT, '.env');
  if (!fs.existsSync(file)) {
    if (env.NEXUS_ENV_FILE) throw new Error(`NEXUS_ENV_FILE not found: ${file}`);
    return undefined;
  }
  process.loadEnvFile(file);
  return file;
}

function intEnv(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(`${key} must be an integer ${min}-${max}, got "${raw}"`);
  return n;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

/**
 * The address to listen on (NFR-SEC-07, TST-003-F8). LAN mode binds 0.0.0.0. Otherwise the hub
 * stays local: a blank NEXUS_HOST means the default 127.0.0.1 (an empty host would make Node
 * listen on every interface), and a non-loopback NEXUS_HOST is refused unless NEXUS_LAN=1, so the
 * hub is never on the network while /server/info reports `lan: false`.
 */
function bindHost(env: NodeJS.ProcessEnv, lan: boolean): string {
  if (lan) return '0.0.0.0';
  const h = (env.NEXUS_HOST ?? '').trim();
  if (h === '') return '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(h.toLowerCase()))
    throw new Error(
      `NEXUS_HOST=${h} would expose the hub on the network; set NEXUS_LAN=1 to do that on purpose`,
    );
  return h;
}

export const DEFAULT_UDP_PORT = 5684;

/** NEXUS_RELAY_*: all three or none. Error messages name variables, never their values. */
function relayConfig(env: NodeJS.ProcessEnv): NonNullable<UdpConfig['relay']> | undefined {
  const url = env.NEXUS_RELAY_URL?.trim() ?? '';
  const hubId = env.NEXUS_RELAY_HUB_ID?.trim() ?? '';
  const secret = env.NEXUS_RELAY_SECRET?.trim() ?? '';
  if (url === '' && hubId === '' && secret === '') return undefined;
  if (url === '' || hubId === '' || secret === '')
    throw new Error('set all of NEXUS_RELAY_URL, NEXUS_RELAY_HUB_ID and NEXUS_RELAY_SECRET');
  const m = /^udp:\/\/(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9.-]+)):(\d{1,5})\/?$/.exec(url);
  const port = Number(m?.[3]);
  if (!m || port < 1 || port > 65535)
    throw new Error('NEXUS_RELAY_URL must look like udp://host:port');
  if (!/^[0-9a-fA-F]{32}$/.test(hubId))
    throw new Error('NEXUS_RELAY_HUB_ID must be 32 hex characters');
  if (!/^[A-Za-z0-9_-]{43}=?$/.test(secret))
    throw new Error('NEXUS_RELAY_SECRET must be 32 bytes, base64url');
  return { host: (m[1] ?? m[2])!, port, hubId: hubId.toLowerCase(), secret };
}

function udpConfig(env: NodeJS.ProcessEnv): UdpConfig | undefined {
  const flag = env.NEXUS_UDP;
  const portSet = (env.NEXUS_UDP_PORT ?? '') !== '';
  const off = flag === '0' || flag === 'false';
  const on = !off && (flag === '1' || flag === 'true' || portSet);
  let direct: UdpConfig['direct'];
  if (on) {
    const port = intEnv(env, 'NEXUS_UDP_PORT', DEFAULT_UDP_PORT, 0, 65535);
    if (port === 3000) throw new Error('NEXUS_UDP_PORT must not be 3000');
    const publicHost = env.NEXUS_UDP_PUBLIC_HOST?.trim();
    direct = { port, ...(publicHost ? { publicHost } : {}) };
  }
  const relay = relayConfig(env);
  if (!direct && !relay) return undefined;
  return {
    ...(direct ? { direct } : {}),
    ...(relay ? { relay } : {}),
    offlineAfterMs: intEnv(env, 'NEXUS_UDP_OFFLINE_AFTER_MS', 65_000, 200, 3_600_000),
  };
}

function signupOpen(env: NodeJS.ProcessEnv): boolean {
  const raw = env.NEXUS_SIGNUP?.trim() ?? '';
  if (raw === '' || raw === 'open') return true;
  if (raw === 'off') return false;
  throw new Error(`NEXUS_SIGNUP must be "open" or "off", got "${raw}"`);
}

/** The contract's `OneTimeCode` is what a client can send: exactly this many characters. */
const SETUP_CODE_LENGTH = 10;

/** A setup code without spaces, hyphens or capitals: how two are compared. */
export const foldSetupCode = (code: string): string => code.replace(/[\s-]/g, '').toLowerCase();

/** Public fingerprints of the Android app's signing certificates, for app links. */
function androidCerts(env: NodeJS.ProcessEnv): string[] {
  const raw = env.NEXUS_ANDROID_CERT_SHA256?.trim() ?? '';
  if (raw === '') return [];
  const certs = raw.split(',').map((c) => c.trim().toUpperCase());
  if (!certs.every((c) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(c)))
    throw new Error(
      'NEXUS_ANDROID_CERT_SHA256 must be SHA-256 certificate fingerprints (32 pairs such as ' +
        'AB:CD, with colons between them), with a comma between two fingerprints',
    );
  return certs;
}

function hostedFlag(env: NodeJS.ProcessEnv): boolean {
  const raw = env.NEXUS_HOSTED?.trim() ?? '';
  if (raw === '' || raw === '0' || raw === 'false') return false;
  if (raw === '1' || raw === 'true') return true;
  throw new Error('NEXUS_HOSTED must be 1 or 0');
}

/** Error messages never repeat a value: an address can carry a password, a code is a secret. */
function hostedConfig(env: NodeJS.ProcessEnv): HostedConfig {
  const raw = env.NEXUS_PUBLIC_URL?.trim() ?? '';
  const wrong = () =>
    new Error(
      'The online hub needs NEXUS_PUBLIC_URL: the address people open, starting with https://, ' +
        'with no path, user name or query (for example https://my-hub.up.railway.app)',
    );
  if (!/^https:\/\/[^/\\?#@\s]+\/?$/i.test(raw)) throw wrong();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw wrong();
  }
  const name = url.hostname;
  if (
    isIP(name.replace(/^\[|\]$/g, '')) !== 0 ||
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name.endsWith('.local') ||
    name.endsWith('.')
  )
    throw new Error('NEXUS_PUBLIC_URL must be a public name, not an address or a local name');

  const typed = env.NEXUS_SETUP_CODE ?? '';
  const setupCode = foldSetupCode(typed);
  // Longer than the contract allows would start a hub that no one could ever set up.
  if (setupCode !== '' && !new RegExp(`^[0-9a-z]{${SETUP_CODE_LENGTH}}$`).test(setupCode))
    throw new Error(
      `NEXUS_SETUP_CODE must be ${SETUP_CODE_LENGTH} letters and digits (spaces and hyphens ` +
        'are ignored); make one with: openssl rand -hex 5',
    );
  return {
    publicUrl: url.origin,
    publicHost: url.host,
    origin: url.origin,
    ...(setupCode ? { setupCode } : {}),
  };
}

/** Settings that make no sense, or are unsafe, on a public hub. */
function refuseForHosted(env: NodeJS.ProcessEnv, lan: boolean, udp: UdpConfig | undefined): void {
  if (lan) throw new Error('NEXUS_LAN=1 is for a hub at home; remove it when NEXUS_HOSTED=1');
  if (udp?.direct)
    throw new Error(
      'The online hub cannot listen for devices over UDP: remove NEXUS_UDP and NEXUS_UDP_PORT ' +
        '(a relay is fine)',
    );
  if (env.NEXUS_MAIL_TRANSPORT?.trim() === 'file' && env.NEXUS_ENV !== 'test')
    throw new Error('NEXUS_MAIL_TRANSPORT=file sends no mail; use brevo, smtp or none online');
}

/** Reads configuration from the environment. Local-only by default (NFR-SEC-07). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): NexusConfig {
  const lan = env.NEXUS_LAN === '1' || env.NEXUS_LAN === 'true';
  const online = hostedFlag(env);
  // Railway and its like say where to listen in PORT.
  const portKey = online && env.PORT ? 'PORT' : 'NEXUS_PORT';
  const port = Number(env[portKey] ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${portKey} must be an integer 0-65535, got "${env[portKey]}"`);
  }
  const udp = udpConfig(env);
  if (online) refuseForHosted(env, lan, udp);
  const hosted = online ? hostedConfig(env) : undefined;
  const certs = androidCerts(env);
  return {
    ...(certs.length ? { androidCerts: certs } : {}),
    ...(udp ? { udp } : {}),
    ...(hosted ? { hosted } : {}),
    host: hosted ? '0.0.0.0' : bindHost(env, lan),
    port,
    lan,
    signup: signupOpen(env),
    emailRequired: online,
    googleNonceRequired: online,
    maxAccounts: intEnv(env, 'NEXUS_MAX_ACCOUNTS', 50, 1, 10_000),
    // One data directory however the hub is started (pnpm start, pnpm dev in backend/, the CLI).
    dataDir: env.NEXUS_DATA_DIR ? path.resolve(env.NEXUS_DATA_DIR) : path.join(REPO_ROOT, 'data'),
    logLevel: env.NEXUS_LOG_LEVEL ?? 'info',
    // src/server or dist/server -> ../../../web/dist
    webDistDir: path.resolve(
      env.NEXUS_WEB_DIST ?? path.join(here, '..', '..', '..', 'web', 'dist'),
    ),
    commandTimeoutMs: intEnv(env, 'NEXUS_COMMAND_TIMEOUT_MS', 5000, 100, 120_000),
    commandWaitMs: intEnv(env, 'NEXUS_COMMAND_WAIT_MS', 8000, 100, 120_000),
    wsHeartbeatMs: intEnv(env, 'NEXUS_WS_HEARTBEAT_MS', 15_000, 1000, 120_000),
    wsMaxPayloadBytes: intEnv(env, 'NEXUS_WS_MAX_PAYLOAD_BYTES', 64 * 1024, 1024, 1024 * 1024),
    eventRetentionDays: intEnv(env, 'NEXUS_EVENT_RETENTION_DAYS', 30, 1, 3650),
    eventRetentionMaxRows: intEnv(env, 'NEXUS_EVENT_RETENTION_MAX_ROWS', 10_000, 100, 10_000_000),
    retentionIntervalMs: intEnv(env, 'NEXUS_RETENTION_INTERVAL_MS', 3_600_000, 1000, 86_400_000),
  };
}
