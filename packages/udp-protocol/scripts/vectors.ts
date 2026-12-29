/**
 * Builds the known-answer test vectors from fixed inputs. Every "key" here is an obviously fake
 * repeated or counting byte pattern.
 */
import { Buffer } from 'node:buffer';
import {
  aeadSeal,
  buildNonce,
  computeCookie,
  CookieJar,
  deriveSessionKeys,
  encodeCookie,
  encodeHeader,
  encodeHello,
  encodeHello2,
  encodeMessage,
  encodeRegistration,
  encodeRelay,
  encodeWelcome,
  hkdfInfo,
  PacketType,
  registrationMac,
  ReplayWindow,
  verifyRegistration,
  type Message,
  type SessionKeys,
} from '../src/index.js';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const fill = (byte: number, length = 32) => Buffer.alloc(length, byte);
const counting = (start: number, length: number) =>
  Buffer.from(Array.from({ length }, (_, i) => (start + i) & 0xff));

const CASES = [
  {
    name: 'ulid-device-id',
    deviceId: 'dev_01JF8Z3W5Q9V2K7M4N6P8R0T1A',
    psk: fill(0x11),
    clientRandom: fill(0x22),
    serverRandom: fill(0x33),
    sessionId: counting(0xa0, 8),
    cookieSecret: fill(0x44),
    address: '192.0.2.10',
    port: 50000,
  },
  {
    name: 'short-device-id',
    deviceId: 'a',
    psk: counting(0, 32),
    clientRandom: counting(0x20, 32),
    serverRandom: counting(0x40, 32),
    sessionId: fill(0xff, 8),
    cookieSecret: counting(0x60, 32),
    address: '2001:db8::1',
    port: 1,
  },
];

const MESSAGES: Message[] = [
  {
    t: 'hello',
    caps: [{ name: 'power', type: 'boolean', writable: true }],
    fw: '1.2.0',
    state: { power: false },
  },
  { t: 'state', s: { power: true } },
  { t: 'cmd', id: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0T1A', cap: 'power', val: true },
  { t: 'ack', id: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0T1A', ok: true, s: { power: true } },
  { t: 'ack', id: 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0T1A', ok: false, err: 'unsupported' },
  { t: 'hb' },
];

function sealedPacket(
  keys: SessionKeys,
  direction: 'c2s' | 's2c',
  type: 'DATA' | 'CLOSE',
  sessionId: Uint8Array,
  counter: bigint,
  plaintext: Buffer,
) {
  const header = encodeHeader(PacketType[type], sessionId, counter);
  const sealed = aeadSeal(keys[direction], counter, header, plaintext);
  return {
    direction,
    type,
    counter: counter.toString(),
    nonce: hex(buildNonce(keys[direction].ivPrefix, counter)),
    aad: hex(header),
    plaintextUtf8: plaintext.toString('utf8'),
    packet: hex(Buffer.concat([header, sealed])),
  };
}

function session(c: (typeof CASES)[number]) {
  const source = { address: c.address, port: c.port };
  const keys = deriveSessionKeys(c.psk, c.clientRandom, c.serverRandom, c.deviceId);
  const cookie = computeCookie(c.cookieSecret, source, c.deviceId, c.clientRandom);
  const welcomeAad = encodeHeader(PacketType.WELCOME, c.sessionId, 0n);
  const welcome = aeadSeal(keys.s2c, 0n, welcomeAad, Buffer.from('welcome'));
  const data = MESSAGES.map((message, i) => {
    const fromHub = message.t === 'cmd';
    const encoded = encodeMessage(message);
    if (!encoded.ok) throw new Error(encoded.error);
    return sealedPacket(
      keys,
      fromHub ? 's2c' : 'c2s',
      'DATA',
      c.sessionId,
      BigInt(i + 1),
      Buffer.from(encoded.value),
    );
  });
  // Large counters catch 32-bit truncation.
  data.push(sealedPacket(keys, 'c2s', 'DATA', c.sessionId, 0x0102030405060708n, Buffer.from('{}')));
  data.push(sealedPacket(keys, 's2c', 'CLOSE', c.sessionId, 100n, Buffer.from('close')));
  return {
    name: c.name,
    deviceId: c.deviceId,
    psk: hex(c.psk),
    clientRandom: hex(c.clientRandom),
    serverRandom: hex(c.serverRandom),
    sessionId: hex(c.sessionId),
    hkdf: {
      salt: hex(Buffer.concat([c.clientRandom, c.serverRandom])),
      info: hex(hkdfInfo(c.deviceId)),
      okm: hex(Buffer.concat([keys.c2s.key, keys.s2c.key, keys.c2s.ivPrefix, keys.s2c.ivPrefix])),
      kC2s: hex(keys.c2s.key),
      kS2c: hex(keys.s2c.key),
      ivPrefixC2s: hex(keys.c2s.ivPrefix),
      ivPrefixS2c: hex(keys.s2c.ivPrefix),
    },
    cookie: {
      secret: hex(c.cookieSecret),
      address: c.address,
      port: c.port,
      value: hex(cookie),
    },
    handshake: {
      hello: hex(encodeHello(c.deviceId, c.clientRandom)),
      cookie: hex(encodeCookie(cookie)),
      hello2: hex(encodeHello2(c.deviceId, c.clientRandom, cookie)),
      welcomeNonce: hex(buildNonce(keys.s2c.ivPrefix, 0n)),
      welcomeAad: hex(welcomeAad),
      welcome: hex(encodeWelcome(c.serverRandom, c.sessionId, welcome)),
    },
    data,
  };
}

function cookieRotation() {
  let now = 0;
  let issued = 0;
  const jar = new CookieJar({ randomBytes: (n) => fill(++issued, n), now: () => now });
  const source = { address: '192.0.2.10', port: 50000 };
  const cookie = jar.issue(source, 'a', fill(0x22));
  return [0, 119_999, 120_000, 239_999, 240_000].map((atMs) => {
    now = atMs;
    return {
      issuedAtMs: 0,
      checkedAtMs: atMs,
      accept: jar.verify(cookie, source, 'a', fill(0x22)),
    };
  });
}

/** Each step is what a receiver decides for that counter, committing the accepted ones. */
function replay() {
  const window = new ReplayWindow();
  return [1, 2, 2, 5, 3, 4, 3, 70, 6, 7, 7, 69, 70, 200, 136, 137, 137, 201, 138].map((n) => {
    const counter = BigInt(n);
    const accept = window.check(counter);
    if (accept) window.commit(counter);
    return { counter: n, accept };
  });
}

function relay() {
  const hubId = counting(0xc0, 16);
  const secret = fill(0x55);
  const nowMs = 1_790_000_000_000;
  const peer = Buffer.from('c000020ac350', 'hex');
  const packet = encodeCookie(fill(0x66, 16));
  const last = BigInt(nowMs);
  const checks = [
    { nowMs },
    { nowMs: nowMs + 60_000 },
    { nowMs: nowMs + 60_001 },
    { nowMs: nowMs - 60_000 },
    { nowMs: nowMs - 60_001 },
    { nowMs, lastTimestamp: last },
  ].map((check) => {
    const envelope = { hubId, timestamp: last, mac: registrationMac(secret, hubId, last) };
    const result = verifyRegistration(envelope, secret, check.nowMs, check.lastTimestamp);
    return {
      timestamp: nowMs,
      nowMs: check.nowMs,
      lastTimestamp: check.lastTimestamp === undefined ? null : nowMs,
      result: result.ok ? 'ok' : result.error,
    };
  });
  return {
    hubId: hex(hubId),
    secret: hex(secret),
    timestamp: nowMs,
    mac: hex(registrationMac(secret, hubId, last)),
    register: hex(encodeRegistration('hub-register', secret, hubId, nowMs)),
    keepalive: hex(encodeRegistration('hub-keepalive', secret, hubId, nowMs)),
    peer: hex(peer),
    innerPacket: hex(packet),
    toHubFromDevice: hex(encodeRelay({ type: 'to-hub', hubId, peer: new Uint8Array(), packet })),
    toHubFromRelay: hex(encodeRelay({ type: 'to-hub', hubId, peer, packet })),
    toDevice: hex(encodeRelay({ type: 'to-device', hubId, peer, packet })),
    checks,
  };
}

export function buildVectors(): string {
  const vectors = {
    protocol: 'NXU/1',
    description: 'Known-answer vectors. Bytes are lowercase hex. See README.md.',
    sessions: CASES.map(session),
    cookieRotation: cookieRotation(),
    replayWindow: replay(),
    relay: relay(),
  };
  return `${JSON.stringify(vectors, null, 2)}\n`;
}
