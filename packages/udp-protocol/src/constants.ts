/** NXU/1 and NXR/1 constants (ADR-0013). Sizes are in bytes, times in milliseconds. */

export const PROTOCOL_VERSION = 1;

export const PacketType = {
  HELLO: 0x1,
  COOKIE: 0x2,
  HELLO2: 0x3,
  WELCOME: 0x4,
  DATA: 0x5,
  CLOSE: 0x6,
} as const;

export const MAX_DATAGRAM_BYTES = 1200;
export const HELLO_BYTES = 96;
export const MAX_DEVICE_ID_BYTES = 40;
export const RANDOM_BYTES = 32;
export const COOKIE_BYTES = 16;
export const SESSION_ID_BYTES = 8;
export const PSK_BYTES = 32;
export const KEY_BYTES = 32;
export const IV_PREFIX_BYTES = 4;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
/** byte0 ‖ sessionId ‖ counter: the header of DATA/CLOSE, and the AAD of every sealed packet. */
export const HEADER_BYTES = 1 + SESSION_ID_BYTES + 8;
/** Largest DATA plaintext a sender may produce. */
export const MAX_PLAINTEXT_BYTES = 1100;
/** Largest NXU packet a conforming sender produces (a full DATA packet). */
export const MAX_PACKET_BYTES = HEADER_BYTES + MAX_PLAINTEXT_BYTES + TAG_BYTES;
export const MAX_COUNTER = 0xffff_ffff_ffff_ffffn;

export const HKDF_INFO_PREFIX = 'nxu/1 ';
export const WELCOME_PLAINTEXT = 'welcome';
export const CLOSE_PLAINTEXT = 'close';

export const COOKIE_ROTATE_MS = 120_000;
export const REPLAY_WINDOW = 64;
/** Unconfirmed handshakes the hub keeps per device (see hub.ts). */
export const MAX_PENDING_SESSIONS = 4;

export const HEARTBEAT_MS = 20_000;
export const OFFLINE_AFTER_MS = 65_000;
export const STATE_REPORT_MS = 60_000;
export const RETRANSMIT_INITIAL_MS = 250;
export const REMEMBERED_COMMAND_IDS = 32;

export const RELAY_MAGIC = 'NXR1';
export const RelayKind = {
  HUB_REGISTER: 0x1,
  HUB_KEEPALIVE: 0x2,
  TO_HUB: 0x3,
  TO_DEVICE: 0x4,
} as const;
export const HUB_ID_BYTES = 16;
export const RELAY_SECRET_BYTES = 32;
export const MAX_PEER_BYTES = 44;
export const RELAY_RENEW_MS = 20_000;
export const RELAY_STALE_MS = 60_000;
