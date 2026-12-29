# Forward-compatibility fixtures

Payloads a **newer** hub may send to an **older** client. They are deliberately *rejected* by the
strict contract schemas (the contract test asserts this) and must still be *accepted* by every
client's response parser (ADR-0007: tolerant responses).

- `DeviceListResponse.unknown_capability.json`: one device has a capability `type` this contract
  version doesn't define. Clients must load both devices and show that one control as
  "unsupported"; the known `power` capability on the same device must still work.
- `MyNetwork.unknown_activity_access.json`: an `activityAccess` this contract version doesn't define.
