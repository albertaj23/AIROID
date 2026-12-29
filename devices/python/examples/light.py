#!/usr/bin/env python3
"""An emulated light.

    NEXUS_DEVICE_KEY=... python examples/light.py --id dev_... --hub 192.168.1.10:5684
    NEXUS_DEVICE_KEY=... python examples/light.py --id dev_... --relay relay.example:5685 --hub-id <hex>
"""

from __future__ import annotations

import argparse
import base64
import os
import signal
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from nexus_device import DeviceClient, light_profile  # noqa: E402


def endpoint(value: str) -> tuple[str, int]:
    host, _, port = value.rpartition(":")
    if not host or not port.isdigit():
        raise argparse.ArgumentTypeError("expected host:port")
    return host.strip("[]"), int(port)


def main() -> None:
    parser = argparse.ArgumentParser(description="Nexus reference light")
    parser.add_argument("--id", required=True)
    parser.add_argument("--key", help="base64url key (better: NEXUS_DEVICE_KEY)")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--hub", type=endpoint)
    target.add_argument("--relay", type=endpoint)
    parser.add_argument("--hub-id", help="32 hex characters, with --relay")
    args = parser.parse_args()

    key = args.key or os.environ.get("NEXUS_DEVICE_KEY", "")
    if not key:
        parser.error("a key is required")
    if args.relay and not args.hub_id:
        parser.error("--relay needs --hub-id")

    client = DeviceClient(
        args.id,
        base64.urlsafe_b64decode(key + "=" * (-len(key) % 4)),
        args.hub or args.relay,
        light_profile(),
        hub_id=bytes.fromhex(args.hub_id) if args.relay else None,
        log=lambda line: print(line, flush=True),
    )
    signal.signal(signal.SIGINT, lambda *_: client.stop())
    signal.signal(signal.SIGTERM, lambda *_: client.stop())
    client.run()


if __name__ == "__main__":
    main()
