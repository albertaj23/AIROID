"""Known-answer tests against packages/udp-protocol/test-vectors.json."""

from __future__ import annotations

import json
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "devices" / "python"))

from nexus_device import codec, messages, relay  # noqa: E402
from nexus_device.crypto import (  # noqa: E402
    COOKIE_ROTATE_MS,
    ReplayWindow,
    compute_cookie,
    derive_session_keys,
    hkdf_sha256,
)
from nexus_device.handshake import Handshake  # noqa: E402
from nexus_device.session import Session  # noqa: E402

VECTORS = json.loads((ROOT / "packages" / "udp-protocol" / "test-vectors.json").read_text("utf-8"))
h = bytes.fromhex


def keys_of(s: dict):
    return derive_session_keys(
        h(s["psk"]), h(s["clientRandom"]), h(s["serverRandom"]), s["deviceId"]
    )


class Vectors(unittest.TestCase):
    def test_hkdf(self) -> None:
        for s in VECTORS["sessions"]:
            v = s["hkdf"]
            okm = hkdf_sha256(h(s["psk"]), h(v["salt"]), h(v["info"]), 72)
            self.assertEqual(okm.hex(), v["okm"])
            keys = keys_of(s)
            self.assertEqual(
                [k.hex() for k in (keys.c2s.key, keys.s2c.key, keys.c2s.iv_prefix, keys.s2c.iv_prefix)],
                [v["kC2s"], v["kS2c"], v["ivPrefixC2s"], v["ivPrefixS2c"]],
            )

    def test_handshake(self) -> None:
        for s in VECTORS["sessions"]:
            v = s["handshake"]
            hs = Handshake(s["deviceId"], h(s["psk"]), lambda _: h(s["clientRandom"]))
            self.assertEqual(hs.start().hex(), v["hello"])
            self.assertEqual(hs.handle(h(v["cookie"])).hex(), v["hello2"])
            self.assertEqual(keys_of(s).s2c.nonce(0).hex(), v["welcomeNonce"])
            aad = codec.encode_header(codec.WELCOME, h(s["sessionId"]), 0)
            self.assertEqual(aad.hex(), v["welcomeAad"])
            tampered = bytearray(h(v["welcome"]))
            tampered[-1] ^= 1
            self.assertIsNone(hs.handle(bytes(tampered)))
            self.assertIsInstance(hs.handle(h(v["welcome"])), Session)

    def test_data_packets(self) -> None:
        for s in VECTORS["sessions"]:
            keys = keys_of(s)
            for d in s["data"]:
                direction = getattr(keys, d["direction"])
                counter = int(d["counter"])
                kind = {"DATA": codec.DATA, "CLOSE": codec.CLOSE}[d["type"]]
                header = codec.encode_header(kind, h(s["sessionId"]), counter)
                plaintext = d["plaintextUtf8"].encode("utf-8")
                self.assertEqual(direction.nonce(counter).hex(), d["nonce"])
                self.assertEqual(header.hex(), d["aad"])
                self.assertEqual(
                    (header + direction.seal(counter, header, plaintext)).hex(), d["packet"]
                )
                self.assertEqual(direction.open(counter, header, h(d["packet"])[17:]), plaintext)
                if d["direction"] == "s2c":
                    session = Session(h(s["sessionId"]), keys)
                    self.assertEqual(session.open(h(d["packet"])), (kind, plaintext))
                    self.assertIsNone(session.open(h(d["packet"])), "replay")

    def test_cookies(self) -> None:
        for s in VECTORS["sessions"]:
            c = s["cookie"]
            value = compute_cookie(
                h(c["secret"]),
                c["address"].encode("ascii"),
                c["port"],
                s["deviceId"],
                h(s["clientRandom"]),
            )
            self.assertEqual(value.hex(), c["value"])
        # The current and the previous secret are accepted.
        for r in VECTORS["cookieRotation"]:
            age = r["checkedAtMs"] // COOKIE_ROTATE_MS - r["issuedAtMs"] // COOKIE_ROTATE_MS
            self.assertEqual(age <= 1, r["accept"], r)

    def test_replay_window(self) -> None:
        window = ReplayWindow()
        for step in VECTORS["replayWindow"]:
            counter = int(step["counter"])
            accepted = window.check(counter)
            self.assertEqual(accepted, step["accept"], step)
            if accepted:
                window.commit(counter)

    def test_relay(self) -> None:
        v = VECTORS["relay"]
        hub_id, secret, peer, inner = h(v["hubId"]), h(v["secret"]), h(v["peer"]), h(v["innerPacket"])
        stamp = v["timestamp"]
        self.assertEqual(relay.registration_mac(secret, hub_id, stamp).hex(), v["mac"])
        for kind, name in ((relay.HUB_REGISTER, "register"), (relay.HUB_KEEPALIVE, "keepalive")):
            self.assertEqual(relay.encode_registration(kind, secret, hub_id, stamp).hex(), v[name])
        self.assertEqual(relay.to_hub(hub_id, inner).hex(), v["toHubFromDevice"])
        for kind, name in ((relay.TO_HUB, "toHubFromRelay"), (relay.TO_DEVICE, "toDevice")):
            self.assertEqual(relay.encode_forward(kind, hub_id, peer, inner).hex(), v[name])
        for c in v["checks"]:
            result = relay.check_timestamp(c["timestamp"], c["nowMs"], c["lastTimestamp"])
            self.assertEqual(result, c["result"], c)

    def test_messages_round_trip(self) -> None:
        for s in VECTORS["sessions"]:
            for d in s["data"]:
                if d["type"] == "DATA":
                    raw = d["plaintextUtf8"].encode("utf-8")
                    self.assertEqual(messages.encode(messages.decode(raw)), raw)


if __name__ == "__main__":
    unittest.main()
