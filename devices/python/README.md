# Python device client

Python 3.10+. The only dependency is [`cryptography`](https://cryptography.io/) (ChaCha20-Poly1305).

```sh
cd devices/python
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
NEXUS_DEVICE_KEY=… .venv/bin/python examples/light.py --id dev_… --hub 192.168.1.10:5684
NEXUS_DEVICE_KEY=… .venv/bin/python examples/light.py --id dev_… --relay relay.example:5685 --hub-id <32 hex>
.venv/bin/python tests/test_vectors.py   # against packages/udp-protocol/test-vectors.json
```

`scripts/verify.sh` runs the vector tests when its interpreter has Python 3.10+ and
`cryptography`, and prints SKIP otherwise. Point it at the venv with
`NEXUS_PYTHON=$PWD/devices/python/.venv/bin/python`.

To drive real hardware, give the profile an `apply` callback:

```python
def apply(capability, value):   # raise an exception to fail the command
    ...

DeviceClient(device_id, key, (host, port), light_profile(apply)).run()
```
