"""HKDF key schedule, AEAD packets, cookies and the replay window."""

from __future__ import annotations

import hashlib
import hmac
import struct
from typing import NamedTuple

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

REPLAY_WINDOW = 64
COOKIE_ROTATE_MS = 120_000


def hkdf_sha256(ikm: bytes, salt: bytes, info: bytes, length: int) -> bytes:
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    out, block = b"", b""
    index = 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([index]), hashlib.sha256).digest()
        out += block
        index += 1
    return out[:length]


class Direction(NamedTuple):
    key: bytes
    iv_prefix: bytes

    def nonce(self, counter: int) -> bytes:
        return self.iv_prefix + struct.pack(">Q", counter)

    def seal(self, counter: int, aad: bytes, plaintext: bytes) -> bytes:
        return ChaCha20Poly1305(self.key).encrypt(self.nonce(counter), plaintext, aad)

    def open(self, counter: int, aad: bytes, sealed: bytes) -> bytes | None:
        try:
            return ChaCha20Poly1305(self.key).decrypt(self.nonce(counter), sealed, aad)
        except InvalidTag:
            return None


class SessionKeys(NamedTuple):
    c2s: Direction
    s2c: Direction


def derive_session_keys(
    psk: bytes, client_random: bytes, server_random: bytes, device_id: str
) -> SessionKeys:
    if len(psk) != 32 or len(client_random) != 32 or len(server_random) != 32:
        raise ValueError("psk and randoms must be 32 bytes")
    okm = hkdf_sha256(
        psk, client_random + server_random, b"nxu/1 " + device_id.encode("ascii"), 72
    )
    return SessionKeys(
        Direction(okm[0:32], okm[64:68]),
        Direction(okm[32:64], okm[68:72]),
    )


def compute_cookie(
    secret: bytes, address: bytes, port: int, device_id: str, client_random: bytes
) -> bytes:
    """Only the hub needs this; it is here so the shared vectors can check it."""
    data = address + struct.pack(">H", port) + device_id.encode("ascii") + client_random
    return hmac.new(secret, data, hashlib.sha256).digest()[:16]


class ReplayWindow:
    """64-packet sliding window: check before authenticating, commit after."""

    def __init__(self) -> None:
        self.top = -1
        self._seen = 0  # bit i set: counter top - i was accepted

    def check(self, counter: int) -> bool:
        if counter > self.top:
            return True
        age = self.top - counter
        return age < REPLAY_WINDOW and not (self._seen >> age) & 1

    def commit(self, counter: int) -> None:
        if counter > self.top:
            shift = counter - self.top
            mask = (1 << REPLAY_WINDOW) - 1
            self._seen = ((self._seen << shift) | 1) & mask if shift < REPLAY_WINDOW else 1
            self.top = counter
        else:
            self._seen |= 1 << (self.top - counter)
