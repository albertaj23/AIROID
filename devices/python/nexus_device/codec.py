"""NXU/1 datagrams. Integers are big-endian; byte 0 is (version << 4) | type."""

from __future__ import annotations

import struct

VERSION = 1
HELLO, COOKIE, HELLO2, WELCOME, DATA, CLOSE = range(1, 7)

HELLO_BYTES = 96
MAX_DATAGRAM = 1200
MAX_PLAINTEXT = 1100
HEADER_BYTES = 17
TAG_BYTES = 16
WELCOME_BYTES = 64
CLOSE_BYTES = HEADER_BYTES + len(b"close") + TAG_BYTES


def first_byte(kind: int) -> bytes:
    return bytes([(VERSION << 4) | kind])


def is_device_id(value: str) -> bool:
    return 1 <= len(value) <= 40 and all(0x21 <= ord(c) <= 0x7E for c in value)


def _id_and_random(kind: int, device_id: str, client_random: bytes) -> bytes:
    if not is_device_id(device_id) or len(client_random) != 32:
        raise ValueError("invalid deviceId or clientRandom")
    return first_byte(kind) + bytes([len(device_id)]) + device_id.encode("ascii") + client_random


def encode_hello(device_id: str, client_random: bytes) -> bytes:
    return _id_and_random(HELLO, device_id, client_random).ljust(HELLO_BYTES, b"\0")


def encode_hello2(device_id: str, client_random: bytes, cookie: bytes) -> bytes:
    if len(cookie) != 16:
        raise ValueError("cookie must be 16 bytes")
    return _id_and_random(HELLO2, device_id, client_random) + cookie


def encode_header(kind: int, session_id: bytes, counter: int) -> bytes:
    """The DATA/CLOSE header, which is also the AAD (WELCOME uses counter 0)."""
    if len(session_id) != 8:
        raise ValueError("sessionId must be 8 bytes")
    return first_byte(kind) + session_id + struct.pack(">Q", counter)


def packet_type(datagram: bytes) -> int | None:
    """The type of a well-sized NXU/1 packet a device can receive, else None."""
    if not datagram or len(datagram) > MAX_DATAGRAM or datagram[0] >> 4 != VERSION:
        return None
    kind, size = datagram[0] & 0x0F, len(datagram)
    valid = {
        COOKIE: size == 17,
        WELCOME: size == WELCOME_BYTES,
        DATA: size >= HEADER_BYTES + TAG_BYTES,
        CLOSE: size == CLOSE_BYTES,
    }
    return kind if valid.get(kind) else None
