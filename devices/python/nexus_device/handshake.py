"""Device side of HELLO -> COOKIE -> HELLO2 -> WELCOME."""

from __future__ import annotations

import os
from typing import Callable

from . import codec
from .crypto import derive_session_keys
from .session import Session


class Handshake:
    def __init__(
        self, device_id: str, psk: bytes, random_bytes: Callable[[int], bytes] = os.urandom
    ) -> None:
        if not codec.is_device_id(device_id) or len(psk) != 32:
            raise ValueError("invalid deviceId, or key is not 32 bytes")
        self._device_id = device_id
        self._psk = psk
        self._random = random_bytes
        self._client_random = b""
        self._state = "idle"
        self.last_packet: bytes | None = None

    def start(self) -> bytes:
        self._client_random = self._random(32)
        self._state = "cookie"
        self.last_packet = codec.encode_hello(self._device_id, self._client_random)
        return self.last_packet

    def handle(self, datagram: bytes) -> bytes | Session | None:
        """A packet to send, the new Session, or None if the datagram is ignored."""
        kind = codec.packet_type(datagram)
        if kind == codec.COOKIE and self._state in ("cookie", "welcome"):
            self._state = "welcome"
            self.last_packet = codec.encode_hello2(
                self._device_id, self._client_random, datagram[1:17]
            )
            return self.last_packet
        if kind != codec.WELCOME or self._state != "welcome":
            return None
        server_random, session_id, sealed = datagram[1:33], datagram[33:41], datagram[41:]
        keys = derive_session_keys(self._psk, self._client_random, server_random, self._device_id)
        aad = codec.encode_header(codec.WELCOME, session_id, 0)
        if keys.s2c.open(0, aad, sealed) != b"welcome":
            return None
        self._state = "established"
        self.last_packet = None
        return Session(session_id, keys)
