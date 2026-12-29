# ADR-0013 — UDP device protocol (NXU/1) and relay

**Status:** Accepted (owner decisions 2026-12-26: real IoT devices over the internet, **including a relay**). Context and alternatives: `docs/plans/WAVE6_PROPOSAL.md` §1.

## Decision summary

- Real devices talk to the hub over **UDP**, using one shared protocol, NXU/1. They connect either **directly**, to the hub's UDP port (LAN or a forwarded port), or **through a relay** that you host. Both the hub and the devices connect out to the relay, which forwards opaque, end-to-end encrypted packets.
- Security uses a per-device 256-bit pre-shared key, issued at provisioning. A cookie-protected handshake derives session keys with HKDF-SHA256, and data packets are encrypted with ChaCha20-Poly1305 (AEAD) and carry a replay window. This follows the DTLS-PSK / Noise-PSK design, and uses only Node's built-in `crypto`.
- One TypeScript implementation, the workspace package **`@nexus/udp-protocol`** (`packages/udp-protocol/`), is shared by the hub, the relay and the Node reference device. It also exports **known-answer test vectors** (`test-vectors.json`); the Python and ESP32 implementations must pass them.
- Only the UDP port faces the internet. The HTTP API and the web app stay on the LAN.

## Wire format (all integers big-endian)

`byte 0 = (version << 4) | type`, where `version = 1`.

| Type | Name | Direction | Body |
|---|---|---|---|
| 0x1 | HELLO | dev → hub | `idLen u8`, `deviceId` (ASCII, ≤ 40), `clientRandom[32]`, zero padding up to 96 bytes total |
| 0x2 | COOKIE | hub → dev | `cookie[16]` (reply ≤ request size: no amplification) |
| 0x3 | HELLO2 | dev → hub | `idLen u8`, `deviceId`, `clientRandom[32]`, `cookie[16]` |
| 0x4 | WELCOME | hub → dev | `serverRandom[32]`, `sessionId[8]`, then AEAD(`k_s2c`, counter 0, plaintext `"welcome"`) |
| 0x5 | DATA | both | `sessionId[8]`, `counter u64`, then AEAD ciphertext + 16-byte tag |
| 0x6 | CLOSE | both | `sessionId[8]`, `counter u64`, then AEAD(`"close"`) |

**Cookie.** `cookie = HMAC-SHA256(cookieSecret, srcAddr ‖ srcPort ‖ deviceId ‖ clientRandom)[0..16]`. `cookieSecret` rotates every 120 s, and the previous one is still accepted. The hub keeps **no state** until a valid HELLO2 arrives. Unknown or revoked device ids get no reply at all.

**Keys.** `HKDF-SHA256(ikm = psk, salt = clientRandom ‖ serverRandom, info = "nxu/1 " ‖ deviceId, L = 72)`. Read the output in order: `k_c2s[32]`, `k_s2c[32]`, `ivPrefix_c2s[4]`, `ivPrefix_s2c[4]`.

**Nonce and AAD.** `nonce = ivPrefix(direction)[4] ‖ counter u64`. The AAD is the plaintext header: byte 0, `sessionId` and `counter`. Each direction keeps its own counter, which starts at 1 for DATA.

**Replay protection.** A 64-packet sliding window per direction. Duplicates, and counters older than the window, are dropped. A new handshake replaces the session; there is at most one session per device.

**Size.** At most 1200 bytes per datagram, so the plaintext payload is at most about 1100 bytes. No IP fragmentation.

## Messages (DATA plaintext, compact JSON)

- `{"t":"hello","caps":[Capability...],"fw":"1.2.0","state":{...}}`: sent first, after WELCOME. Capabilities are validated against the contract's `Capability` schema; unknown capability types are tolerated, as in ADR-0004.
- `{"t":"state","s":{...}}`: reported state, sent on change and every 60 s.
- `{"t":"cmd","id":"cmd_…","cap":"brightness","val":60}`: from the hub. The device applies it and answers `{"t":"ack","id":…,"ok":true,"s":{...}}` or `{"t":"ack","id":…,"ok":false,"err":"…"}`. The device remembers the last 32 command ids and re-acks a duplicate without applying it again.
- `{"t":"hb"}`: a heartbeat every 20 s. It keeps NAT mappings open; three missed heartbeats (65 s) mark the device offline.
- **Retransmits.** The hub resends `cmd` after 250 ms, 500 ms, 1 s and 2 s, and so on, until it gets an ack or the command timeout passes. The command record then ends `succeeded`, `failed` or `timed_out` exactly as today (ADR-0005).

## Relay (NXR/1)

A separate service in `relay/`, with its own Dockerfile and README, meant for a small VPS. It forwards opaque NXU packets between a hub and its devices.

**Outer envelope.** `"NXR1"[4]`, `kind u8` (`0x1` hub-register, `0x2` hub-keepalive, `0x3` to-hub, `0x4` to-device), `hubId[16]`, then, for `0x3`/`0x4`, `peer` (an `addrLen u8` and the address), then the inner NXU packet.

**Hub registration.** The hub registers with an HMAC over `hubId ‖ timestamp` using the **hub–relay secret**, a per-hub 32-byte secret that the relay operator configures. Registration is renewed every 20 s, and stale timestamps (more than 60 s old) are rejected. The relay forwards device packets only to the hub's current registered address, and only after it has registered.

**Devices.** Devices send `to-hub` envelopes to the relay. The relay records the device's source address and hands it to the hub as `peer`; the hub replies with `to-device` envelopes naming that peer.

**What the relay can and cannot see.** It never holds device keys and cannot decrypt anything. It sees only `hubId`, sizes, timing and addresses.

**Limits.** Rate limits per source and per hub; a 1200-byte maximum; drop anything malformed. It keeps no logs of payloads.

## Provisioning and hub integration

- **Contract.** `AdapterType` gains `udp`. Admins only: `POST /devices/udp/provision` with `{ name, type, via: "direct" | "relay" }` returns `{ deviceId, key (base64url, shown once), hub: { host, port } | relay: { host, port, hubId } }`. Also `POST /devices/:id/udp/rotate-key` and `DELETE /devices/:id/udp/key` (revoke). The key is stored encrypted at rest with a hub master key from `NEXUS_SECRET_KEY` (env), or generated into the data dir with 0600 permissions.
- **Joining.** A device's first verified `hello` either fills in the capabilities of a provisioned device or, if the card says so, creates a discovery candidate waiting for approval. The device then behaves like any other: state, commands, events, realtime.
- **Config.** `NEXUS_UDP_PORT` (default 5684, off unless set or `NEXUS_UDP=1`), `NEXUS_RELAY_URL` (`udp://host:port`), `NEXUS_RELAY_HUB_ID` and `NEXUS_RELAY_SECRET`. Secrets are never logged, and the security sweep checks this.

## Testing requirements

- Known-answer vectors cover HKDF output, nonce construction, AEAD packets, cookie computation and replay-window decisions.
- Fuzzing of the datagram parser: random and mutated packets never crash and never get a reply bigger than the request.
- Chaos: 20 % packet loss plus reordering, and commands still reach a final state.
- End to end: the Node reference device against a real hub, directly and through a local relay.
- Python vectors in CI. The ESP32 sample compiles only.

## Consequences

- New workspaces `packages/udp-protocol`, `relay` and `devices` (reference clients). The pnpm workspace list and `verify.sh` scopes grow.
- Internet exposure is opt-in and limited to one UDP port, or none when the relay is used.

## Addendum (PROTO-001, 2026-12-26): decisions the implementation pinned down

These rules are normative for every implementation (hub, relay, Node, Python, ESP32). `packages/udp-protocol/README.md` and `test-vectors.json` are the reference.

**Session replacement**

- HELLO2 does not prove that the sender holds the key, and `deviceId` travels in the clear. So a new handshake creates a **pending** session. There is at most one pending session per source, and at most 4 per device.
- The pending session **replaces** the active one only when the first DATA packet authenticates under the new keys.
- Devices **must** send `hello` immediately after WELCOME. The hub sends no `cmd` on a session before that.
- A repeated HELLO2 (same `clientRandom` and source) gets the identical WELCOME.
- What this protects: an attacker who knows a `deviceId` can at worst delay a device's reconnect. They cannot knock an authenticated session off.

**Framing**

- HELLO is exactly 96 bytes, zero-padded. HELLO2 is not padded.
- `deviceId` is printable ASCII, at most 40 bytes.
- WELCOME is 64 bytes. Its AAD is `0x14‖sessionId‖u64 0`, and `serverRandom` is not part of it. A WELCOME may be larger than its HELLO2, which is acceptable only because the cookie has already proved the address.

**Cookie input**

- The input is `address bytes ‖ port u16 ‖ deviceId ‖ clientRandom`.
- On the direct path the address is the IP as text, with the real port.
- Via the relay, the address is the relay's `peer` bytes, with port 0.

**Sizes**

- Plaintext is capped at 1100 bytes on send.
- Inside a relay envelope the inner packet is at most 1133 bytes and `peer` at most 44 bytes, so an envelope never exceeds 1200 bytes.

**Relay**

- Register and keepalive bodies are both `timestamp u64 (Unix ms) ‖ mac[32]`. The relay rejects timestamps older than 60 s, **and any timestamp not newer than the last one it accepted** from that hub.
- Devices send `to-hub` envelopes with `addrLen = 0`, and the relay fills in `peer`.
- The relay sends devices the bare NXU packet, with no envelope.

**Messages**

- Capabilities of unknown types are dropped from `hello` and listed as ignored. `caps` may be empty.
- Command ids match `cmd_[A-Za-z0-9_-]{1,60}`.

**Environment encoding**

- `NEXUS_RELAY_HUB_ID` is 32 hex characters (16 bytes).
- `NEXUS_RELAY_SECRET` and device keys are base64url, 32 bytes.

**Hub duties**

- On revoke and on key rotation, the hub calls `forget(deviceId)`, which drops the active and pending sessions.
- Offline timing and retransmits live in the hub adapter (BE-012), not in the package.

## Addendum 2 (SDK-001, RELAY-001, BE-012, 2026-12-26)

**Heartbeats and hello**

- **Heartbeat echo.** The hub answers every device `{"t":"hb"}` with `{"t":"hb"}`. A client that hears nothing authenticated from the hub for 65 s starts a new handshake while keeping the old session.
- **`hello` is repeated.** Clients send it right after WELCOME, again about 1 s and 3 s later, and on every session refresh. The hub handles it idempotently: no new events and no state churn.
- **First command.** The hub sends no `cmd` before the first *authenticated* packet on a session (`hello` or `hb`).

**Relay**

- **`peer` format.** A binary IP (4 or 16 bytes) followed by a u16 port. It is opaque to the hub, which echoes it unchanged.
- **Registration.** Register and keepalive are the same message, so a keepalive re-registers, for example after a relay restart. There is no registration acknowledgement: the hub reports `relayStatus: registering` until relay traffic arrives.
- **Isolation.** A `to-hub` envelope sent from a registered hub's address is dropped. `to-device` is accepted only from that hub's registered address, and only for a peer seen within the last 90 s.

**Provisioning API (as built)**

- `POST /devices/udp/provision` → `{ device, key, connect: { mode: 'direct', host, port } | { mode: 'relay', host, port, hubId } }`.
- `rotate-key` returns the same shape. `DELETE …/udp/key` is idempotent and answers 204.
- `Device.capabilities` may be empty until the first `hello`.

**Timing**

- A device is online on any authenticated packet, and offline after `NEXUS_UDP_OFFLINE_AFTER_MS` (default 65 000) or a CLOSE.
- `cmd` is retransmitted after 250 ms, 500 ms, 1 s and 2 s, then every 4 s until the command timeout.
