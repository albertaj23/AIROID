"""One established session, seen from the device."""

from __future__ import annotations

import struct

from . import codec
from .crypto import ReplayWindow, SessionKeys


class Session:
    def __init__(self, session_id: bytes, keys: SessionKeys) -> None:
        self.session_id = session_id
        self._keys = keys
        self._window = ReplayWindow()
        self._counter = 1

    def seal(self, plaintext: bytes, kind: int = codec.DATA) -> bytes:
        if len(plaintext) > codec.MAX_PLAINTEXT:
            raise ValueError("plaintext too large")
        header = codec.encode_header(kind, self.session_id, self._counter)
        sealed = self._keys.c2s.seal(self._counter, header, plaintext)
        self._counter += 1
        return header + sealed

    def close(self) -> bytes:
        return self.seal(b"close", codec.CLOSE)

    def open(self, datagram: bytes) -> tuple[int, bytes] | None:
        """(type, plaintext) of an authentic, fresh DATA or CLOSE packet, else None."""
        kind = codec.packet_type(datagram)
        if kind not in (codec.DATA, codec.CLOSE) or datagram[1:9] != self.session_id:
            return None
        counter = struct.unpack(">Q", datagram[9:17])[0]
        if counter == 0 or not self._window.check(counter):
            return None
        header = datagram[: codec.HEADER_BYTES]
        plaintext = self._keys.s2c.open(counter, header, datagram[codec.HEADER_BYTES :])
        if plaintext is None:
            return None
        self._window.commit(counter)
        if kind == codec.CLOSE and plaintext != b"close":
            return None
        return kind, plaintext
