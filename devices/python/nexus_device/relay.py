"""NXR/1 relay envelope. A device only sends `to-hub`; it receives bare NXU packets."""

from __future__ import annotations

import hashlib
import hmac
import struct

MAGIC = b"NXR1"
HUB_REGISTER, HUB_KEEPALIVE, TO_HUB, TO_DEVICE = range(1, 5)
MAX_PEER = 44
MAX_PACKET = 1133
STALE_MS = 60_000


def encode_forward(kind: int, hub_id: bytes, peer: bytes, packet: bytes) -> bytes:
    if len(hub_id) != 16 or len(peer) > MAX_PEER or not 1 <= len(packet) <= MAX_PACKET:
        raise ValueError("invalid relay envelope")
    return MAGIC + bytes([kind]) + hub_id + bytes([len(peer)]) + peer + packet


def to_hub(hub_id: bytes, packet: bytes) -> bytes:
    return encode_forward(TO_HUB, hub_id, b"", packet)


# Hub and relay side, kept here so the shared vectors can check them.


def registration_mac(secret: bytes, hub_id: bytes, timestamp: int) -> bytes:
    return hmac.new(secret, hub_id + struct.pack(">Q", timestamp), hashlib.sha256).digest()


def encode_registration(kind: int, secret: bytes, hub_id: bytes, timestamp: int) -> bytes:
    mac = registration_mac(secret, hub_id, timestamp)
    return MAGIC + bytes([kind]) + hub_id + struct.pack(">Q", timestamp) + mac


def check_timestamp(timestamp: int, now_ms: int, last: int | None) -> str:
    if abs(now_ms - timestamp) > STALE_MS:
        return "stale"
    if last is not None and timestamp <= last:
        return "replayed"
    return "ok"
