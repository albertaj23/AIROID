# @nexus/udp-protocol

NXU/1 (device and hub over UDP) and the NXR/1 relay envelope, as specified in
[ADR-0013](../../docs/decisions/ADR-0013-udp-device-protocol-and-relay.md). Shared by the hub, the
relay and the Node reference device. Runtime imports: `node:crypto` and `node:buffer` only.

```sh
pnpm --filter @nexus/udp-protocol test         # includes the vector drift check
pnpm --filter @nexus/udp-protocol gen:vectors  # rewrite test-vectors.json after a deliberate change
```

## Use

- **Device:** `new DeviceHandshake({ deviceId, psk })`; send `start()`, feed datagrams to
  `handle()` until it returns a `Session`; send `hello` first, then use `session.seal/open`,
  `encodeMessage/decodeMessage` and `RecentCommands`.
- **Hub:** `new HubProtocol({ lookupPsk })`; feed every datagram to `handle(datagram, source)`.
  Send `reply.packet` back to the source. Use `seal`, `close` and `forget` (revoke, key rotation).
  `seal` and `session.seal` throw on more than 1100 bytes of plaintext.
- **Relay:** `decodeRelay`, `encodeRelay`, `verifyRegistration`.

## Details the ADR leaves to the implementation

All other implementations (Python, ESP32) must follow these too.

- A HELLO is exactly 96 bytes, padding all zero. Device ids are 1–40 bytes of printable ASCII
  (0x21–0x7e). HELLO2 has no padding.
- The WELCOME AAD is `0x14 ‖ sessionId ‖ u64 0`; `serverRandom` is not part of it (it is bound
  through the keys). WELCOME is 64 bytes and CLOSE 38.
- The cookie input is `address bytes ‖ port u16 ‖ deviceId ‖ clientRandom`. Only the hub computes
  it. The direct listener passes the IP as text; over the relay it is the `peer` bytes, port 0.
- HELLO2 does not prove possession of the key, so the hub replaces a device's session only when a
  DATA packet authenticates under the new one. **A device must send its `hello` right after
  WELCOME**, and repeat the handshake if the hub stays silent.
- A repeated HELLO2 (same clientRandom and source) gets the identical WELCOME.
- A device that gets no answer to HELLO2 starts again from HELLO with a new clientRandom.
- `hello` capabilities of unknown types are left out and reported in `ignoredCapabilities`.

## Relay envelope

`"NXR1" ‖ kind u8 ‖ hubId[16]`, followed by:

- kinds 0x1 register and 0x2 keepalive: `timestamp u64 ‖ mac[32]`, where the timestamp is Unix
  **milliseconds** and `mac = HMAC-SHA256(secret, hubId ‖ timestamp)`. A relay rejects a
  difference of more than 60 000 ms and any timestamp not newer than the last one it accepted.
- kinds 0x3 to-hub and 0x4 to-device: `addrLen u8 ‖ peer[addrLen] ‖ NXU packet`. `peer` is opaque
  to the hub, at most 44 bytes. A device sends `addrLen = 0`; the relay fills it in.

The relay sends the device the **bare NXU packet**, without an envelope. An envelope is at most
1200 bytes, and the inner packet at most 1133 (a full DATA packet).

## Test vectors (`test-vectors.json`)

Bytes are lowercase hex; 64-bit counters are decimal strings. All keys are fake patterns.

| Field | Contents |
|---|---|
| `sessions[].deviceId`, `psk`, `clientRandom`, `serverRandom`, `sessionId` | inputs |
| `sessions[].hkdf` | `salt`, `info`, the 72-byte `okm` and its split (`kC2s`, `kS2c`, `ivPrefixC2s`, `ivPrefixS2c`) |
| `sessions[].cookie` | `secret`, `address` (ASCII text), `port` → `value` |
| `sessions[].handshake` | the whole HELLO, COOKIE, HELLO2 and WELCOME datagrams, plus the WELCOME nonce and AAD |
| `sessions[].data[]` | `direction`, `type`, `counter`, `nonce`, `aad`, `plaintextUtf8` → `packet` |
| `cookieRotation[]` | a cookie issued at `issuedAtMs` (hub start, 0): is it accepted at `checkedAtMs`? |
| `replayWindow[]` | feed `counter` in order to one window; `accept` is the expected decision |
| `relay` | `hubId`, `secret`, `timestamp` → `mac`; whole envelopes; `checks[]` for stale and replayed registrations |

An implementation should build the same bytes for `hello`, `hello2`, each `data[].packet` and the
relay envelopes, and open every packet the other side would send. JSON plaintext is compared as the
exact bytes given; receivers must not depend on key order.
