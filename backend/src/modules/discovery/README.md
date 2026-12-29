# Discovery providers

Discovery (FR-DISC-01…05) is a small framework: a **provider** scans one source and returns
`CandidateSeed`s; the discovery module turns them into in-memory **candidates** (ADR-0007 §5).
A candidate becomes a device only when a user approves it (FR-DISC-05).

```ts
interface DiscoveryProvider {
  source: DiscoverySource; // 'simulator' | 'mdns' | 'ssdp' | 'mqtt'
  scan(): Promise<CandidateSeed[]>; // key must be stable per source (no duplicates on re-scan)
}
```

## Implemented

- `simulator` — `providers/simulated.ts`: one virtual device per simulator profile (FR-DISC-02).

## Future providers (not implemented in the MVP)

| Source | Where it would live              | Notes                                                                                        |
| ------ | -------------------------------- | -------------------------------------------------------------------------------------------- |
| `mdns` | `providers/mdns.ts` (FR-DISC-03) | Browse `_hap._tcp`, `_googlecast._tcp`, … Key: service instance name. Needs a CCR for the dependency-cruiser rule that limits `bonjour-service` to `modules/network`. |
| `ssdp` | `providers/ssdp.ts` (FR-DISC-04) | M-SEARCH on 239.255.255.250:1900. Key: `USN`.                                                |
| `mqtt` | `providers/mqtt.ts` (FR-DISC-04) | Subscribe to `homeassistant/+/+/config`-style topics. Key: the device's unique id.           |

Each future provider also needs a matching device adapter (see `adapters/`) before its candidates
can be approved; until then registration answers `ADAPTER_UNAVAILABLE`.

## UDP devices (ADR-0013)

There are no UDP candidates: a device that was not provisioned has no key, so the hub cannot
authenticate it and never answers it. A provisioned device's first verified `hello` fills in its
capabilities (the adapter reports them through the protocol module).
