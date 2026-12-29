"""A small blocking device client: handshake, hello, commands, state and heartbeats."""

from __future__ import annotations

import math
import random
import socket
import time
from dataclasses import dataclass, field
from typing import Callable

from . import codec, messages, relay
from .handshake import Handshake
from .session import Session

HEARTBEAT_S = 20.0
STATE_REPORT_S = 60.0
HUB_SILENCE_S = 65.0
MAX_BACKOFF_S = 30.0


@dataclass
class Profile:
    capabilities: list[dict]
    state: dict
    fw: str = "python-ref-0.1.0"
    # Called with (capability, value) to drive hardware; raise ValueError to refuse.
    apply: Callable[[str, object], None] = field(default=lambda name, value: None)

    def reject(self, name: str, value: object) -> str | None:
        cap = next((c for c in self.capabilities if c["name"] == name), None)
        if cap is None:
            return "unknown capability"
        if not cap["writable"]:
            return "capability is read-only"
        kind = cap["type"]
        if kind == "boolean":
            return None if isinstance(value, bool) else "expected a boolean"
        if kind == "enum":
            return None if value in cap["values"] else "not an allowed value"
        if kind == "string":
            fits = isinstance(value, str) and len(value) <= cap["maxLength"]
            return None if fits else "invalid string"
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return "expected a number"
        if not math.isfinite(value) or (kind == "integer" and value != int(value)):
            return "expected an integer" if kind == "integer" else "expected a number"
        return None if cap["min"] <= value <= cap["max"] else "out of range"


def light_profile(apply: Callable[[str, object], None] = lambda name, value: None) -> Profile:
    return Profile(
        capabilities=[
            {"name": "power", "type": "boolean", "writable": True, "label": "Power"},
            {
                "name": "brightness",
                "type": "integer",
                "writable": True,
                "min": 0,
                "max": 100,
                "unit": "%",
            },
        ],
        state={"power": False, "brightness": 80},
        apply=apply,
    )


class DeviceClient:
    """Pass `hub_id` (16 bytes) to reach the hub through a relay at (host, port)."""

    def __init__(
        self,
        device_id: str,
        key: bytes,
        address: tuple[str, int],
        profile: Profile,
        hub_id: bytes | None = None,
        log: Callable[[str], None] = lambda line: None,
    ) -> None:
        if hub_id is not None and len(hub_id) != 16:
            raise ValueError("hubId must be 16 bytes")
        self._handshake = Handshake(device_id, key)
        self._profile = profile
        self._address = address
        self._hub_id = hub_id
        self._log = log
        self._recent = messages.RecentCommands()
        self._session: Session | None = None
        self._socket: socket.socket | None = None
        self._running = False
        self.state = dict(profile.state)

    def stop(self) -> None:
        """Makes run() send CLOSE and return (safe from a signal handler)."""
        self._running = False

    def run(self) -> None:
        family = socket.AF_INET6 if ":" in self._address[0] else socket.AF_INET
        self._running = True
        with socket.socket(family, socket.SOCK_DGRAM) as sock:
            self._socket = sock
            sock.settimeout(0.2)
            try:
                self._loop(sock)
            finally:
                if self._session is not None:
                    self._transmit(self._session.close())
                    self._session = None

    def _loop(self, sock: socket.socket) -> None:
        now = time.monotonic()
        attempts = 0
        retry_at: float | None = now  # None: no handshake in progress
        heard_at = now
        hello_at: list[float] = []
        beat_at = now + HEARTBEAT_S
        report_at = now + STATE_REPORT_S

        while self._running:
            now = time.monotonic()
            if self._session is not None and retry_at is None and now - heard_at > HUB_SILENCE_S:
                # Silence is normal if the hub does not answer heartbeats: refresh the session
                # while keeping the old one.
                attempts, retry_at = 0, now
                self._handshake.last_packet = None
            if retry_at is not None and now >= retry_at:
                again = self._handshake.last_packet if attempts % 2 == 1 else None
                self._transmit(again or self._handshake.start())
                retry_at = now + min(MAX_BACKOFF_S, 2.0**attempts) * random.uniform(1, 1.2)
                attempts += 1
            if hello_at and now >= hello_at[0]:
                hello_at.pop(0)
                self._hello()
            if now >= beat_at:
                self._send({"t": "hb"})
                beat_at = now + HEARTBEAT_S
            if now >= report_at:
                self._send({"t": "state", "s": self.state})
                report_at = now + STATE_REPORT_S

            try:
                datagram = sock.recv(2048)
            except socket.timeout:
                continue
            except OSError:  # e.g. an ICMP error reported on the next receive
                time.sleep(0.2)
                continue

            kind = codec.packet_type(datagram)
            if kind in (codec.COOKIE, codec.WELCOME):
                result = self._handshake.handle(datagram)
                if isinstance(result, Session):
                    self._session = result
                    retry_at, heard_at = None, time.monotonic()
                    self._log("connected")
                    self._hello()
                    hello_at = [heard_at + 1, heard_at + 3]
                elif result is not None:
                    self._transmit(result)
                continue
            opened = self._session.open(datagram) if self._session else None
            if opened is None:
                continue
            if opened[0] == codec.CLOSE:
                self._log("closed by the hub; reconnecting")
                self._session, hello_at = None, []
                attempts, retry_at = 0, time.monotonic() + 1
                self._handshake.last_packet = None
                continue
            heard_at = time.monotonic()
            message = messages.decode(opened[1])
            if message is not None and messages.is_command(message):
                self._command(message)

    def _transmit(self, packet: bytes) -> None:
        assert self._socket is not None
        datagram = relay.to_hub(self._hub_id, packet) if self._hub_id else packet
        try:
            self._socket.sendto(datagram, self._address)
        except OSError as error:
            self._log(f"send failed: {error}")

    def _send(self, message: dict) -> None:
        if self._session is not None:
            self._transmit(self._session.seal(messages.encode(message)))

    def _hello(self) -> None:
        profile = self._profile
        self._send(
            {"t": "hello", "caps": profile.capabilities, "fw": profile.fw, "state": self.state}
        )

    def _command(self, command: dict) -> None:
        command_id, name, value = command["id"], command["cap"], command["val"]
        ack = self._recent.get(command_id)
        if ack is None:
            reason = self._profile.reject(name, value)
            if reason is None:
                try:
                    self._profile.apply(name, value)
                except Exception as error:  # a driver failure becomes a failed command
                    reason = str(error)[:256] or "failed"
            if reason is None:
                self.state[name] = value
                ack = {"t": "ack", "id": command_id, "ok": True, "s": dict(self.state)}
                self._log(f"{name} = {value!r}")
            else:
                ack = {"t": "ack", "id": command_id, "ok": False, "err": reason}
                self._log(f"rejected {name}: {reason}")
            self._recent.remember(ack)
        self._send(ack)
