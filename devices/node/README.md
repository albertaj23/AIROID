# @nexus/device-node

An emulated device on Node `dgram` and `@nexus/udp-protocol`.

```sh
pnpm --filter @nexus/udp-protocol build && pnpm --filter @nexus/device-node build
export NEXUS_DEVICE_KEY=…   # or --key
node devices/node/dist/cli.js --id dev_… --hub 192.168.1.10:5684 --profile light
node devices/node/dist/cli.js --id dev_… --relay relay.example:5685 --hub-id <32 hex> --profile plug
```

`--profile` is `light`, `plug`, `sensor` or a JSON file (see `profiles/thermostat.json`):
`capabilities` (the contract's `Capability`), `state`, optional `fw`, and optional `drift`
(`{ "<name>": { "step", "min", "max", "whileOn"? } }`). Ctrl-C sends `CLOSE`.

## In tests

```ts
import { startDevice } from '@nexus/device-node';

const device = startDevice({
  deviceId,
  key, // bytes or base64url
  hub: { host: '127.0.0.1', port }, // or relay: { host, port, hubId }
  profile: 'light',
  bindAddress: '127.0.0.1',
  timing: { retryMs: 50 }, // any of retryMs, maxBackoffMs, heartbeatMs, stateReportMs, hubSilenceMs, driftMs
});
device.on('command', ({ cap, val, ok, duplicate }) => {});
device.set({ power: true }); // a local change, reported to the hub
device.state; // a copy
await device.stop();
```

Events: `connected`, `disconnected` (`hub_close` | `hub_silent`), `command`, `state`, `error`.
`connected` means the handshake finished; the hub has the device once its `hello` arrives.
