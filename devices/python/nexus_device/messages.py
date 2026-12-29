"""Compact JSON messages carried in DATA packets."""

from __future__ import annotations

import json
import math
import re
from collections import OrderedDict

from .codec import MAX_PLAINTEXT

REMEMBERED_COMMANDS = 32
_COMMAND_ID = re.compile(r"cmd_[A-Za-z0-9_-]{1,60}")


def encode(message: dict) -> bytes:
    data = json.dumps(message, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    raw = data.encode("utf-8")
    if len(raw) > MAX_PLAINTEXT:
        raise ValueError("message too large")
    return raw


def decode(plaintext: bytes) -> dict | None:
    if len(plaintext) > MAX_PLAINTEXT:
        return None
    try:
        message = json.loads(plaintext.decode("utf-8"))
    except (ValueError, RecursionError):
        return None
    return message if isinstance(message, dict) else None


def is_command(message: dict) -> bool:
    val = message.get("val")
    return (
        message.get("t") == "cmd"
        and isinstance(message.get("id"), str)
        and _COMMAND_ID.fullmatch(message["id"]) is not None
        and isinstance(message.get("cap"), str)
        and isinstance(val, (bool, int, float, str))
        and not (isinstance(val, float) and not math.isfinite(val))
    )


class RecentCommands:
    """The acks of the last 32 commands, so a retransmission is answered, not re-applied."""

    def __init__(self) -> None:
        self._acks: OrderedDict[str, dict] = OrderedDict()

    def get(self, command_id: str) -> dict | None:
        return self._acks.get(command_id)

    def remember(self, ack: dict) -> None:
        self._acks[ack["id"]] = ack
        if len(self._acks) > REMEMBERED_COMMANDS:
            self._acks.popitem(last=False)
