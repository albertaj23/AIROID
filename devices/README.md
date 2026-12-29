# Reference device clients

Three implementations of the device side of NXU/1
([ADR-0013](../docs/decisions/ADR-0013-udp-device-protocol-and-relay.md)).

| Folder | Use it to | Needs |
|---|---|---|
| [`node/`](node/README.md) | try the hub without hardware, and drive hub integration tests | Node 22+ (this workspace) |
| [`python/`](python/README.md) | build a device on a Raspberry Pi or any Linux board | Python 3.10+, `cryptography` |
| [`esp32/`](esp32/README.md) | start firmware for a microcontroller | an ESP32 and the Arduino core |

## Connecting a device

An admin provisions the device on the hub ("Add a real device"). The hub shows, **once**:

- the device id (`dev_…`) and its key (base64url, 32 bytes);
- the address: the hub's `host:port` (direct), or the relay's `host:port` and the hub id (relay).

Use **direct** when the device can reach the hub's UDP port (same LAN, or a forwarded port). Use
the **relay** when neither side can accept incoming connections.

## Security notes

- **Keep the key secret.** Anyone who has it can impersonate that device. Do not commit it, log it
  or paste it into chats. Prefer an environment variable or a git-ignored file to a command-line
  argument, which other local users can see in the process list.
- Each device has its own key. Never share one key between devices.
- **Revocation.** Revoking a key (or rotating it) on the hub drops the device's sessions at once,
  and the hub then ignores it silently. After rotation, give the device the new key.
- A key stored on a microcontroller can be read by someone with physical access unless flash
  encryption is enabled. Revoke the key of a lost or stolen device.
- Traffic is encrypted end to end between device and hub. A relay sees addresses, sizes, timing and
  the hub id, never keys or contents. The device id is visible in the clear during the handshake.

## Behaviour shared by all three

- `hello` right after the handshake (repeated shortly after, in case it was lost), a heartbeat
  every 20 s, a state report every 60 s, and a `CLOSE` on a clean exit (Node and Python).
- A repeated command id (of the last 32) is answered again and not applied again.
- Handshake retries back off from 1 s to 30 s.
- NXU/1 does not require the hub to answer heartbeats. A device that has heard nothing
  authenticated for 65 s therefore runs a new handshake while keeping its current session, which
  also recovers from a hub restart.

## Provisioning string (QR code)

The hub's "Add a real device" screen shows the credentials once, as text and as a QR code holding:

```
nxu1:<deviceId>:<key>:<mode>:<host>:<port>[:<hubId>]
```

- `mode` is `direct` or `relay`; `hubId` (32 hex characters) is present only for `relay`.
- An IPv6 `host` is written in square brackets, e.g. `[2001:db8::7]`.
- It contains the device key: treat it as a secret (don't paste it into chats or commit it). If it leaks, **Rotate key** on the device page; **Revoke key** disconnects the device.
