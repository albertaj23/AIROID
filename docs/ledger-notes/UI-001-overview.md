# UI-001 — Overview composition (branch feature/UI-001-overview, from ui2-base 3eaa500)

## What changed (product section 1: Overview; touches 4 Activity and 5 Hub)
`/` keeps the existing device collection (category/group switch, cards, totals, tour, empty state)
and gains, per FRONTEND_ARCHITECTURE "Overview landing page blueprint":
- **Device summary row** (`dl` "Device summary"): Offline, Unknown, Groups counts.
- **Hub card** (aside): this browser's sync state (+ stale mark), hub version, uptime, LAN mode,
  every advertised URL with Copy, "Connect a phone" link when a LAN URL exists, LAN-off
  explanation, and "As of" fetch time. Failure: local alert with Retry; devices stay usable.
- **Recent activity** (aside): latest 5 events, device link, relative time with absolute title,
  "All events" link. Empty and failure states are local.
- Layout: two columns at >= 64rem (devices wide, aside 18-22rem); stacks devices-first below.
- The h1 stays "Devices" (10+ existing tests and the nav name rely on it); renaming to
  "Overview" is a separate, coordinated copy change.

## Data source for every new value
| Value | Source |
|---|---|
| Offline / Unknown counts | device store `status` (`useDevices`); unknown = total - online - offline |
| Groups count | device store `groups` (`useGroups`) |
| This browser state / stale | `SyncStatusStore` (`useSyncStatus`), same labels as the header indicator |
| Version, LAN mode, URLs | `GET /server/info` (`api.getServerInfo`, query key `serverInfo`, refreshed on `server:status`) |
| Uptime | `now() - ServerInfo.startedAt` |
| "As of" | TanStack Query `dataUpdatedAt` for that request |
| Recent events | `GET /events?limit=5` (`api.listEvents`) |

## Files
`web/src/components/OverviewPanels.tsx` (new), `web/src/pages/DashboardPage.tsx`,
`web/src/lib/format.ts` (`durationText`), `web/src/realtime/syncStatus.ts` (`SYNC_TEXT` moved
here from ConnectionIndicator for lint/fast-refresh; text unchanged),
`web/src/components/ConnectionIndicator.tsx`, `web/src/styles.css` (tokens only),
`web/tests/ui/dashboard.test.tsx`, `web/tests/unit/format.test.ts`. Dependencies: none.

## Checks
- `pnpm --filter @nexus/web typecheck` / `lint`: pass. `test`: 21 files, 288 tests pass
  (pre-existing coverage notice: v8 cannot parse `src/components/widgets/README.md`; not a failure).
- `build`: pass (existing chunk-size warning).
- `scripts/verify.sh --scope web --level full`: PASS (G0-G8; G9-G11 skipped by scope; G12 no emulator).
- `scripts/verify.sh --level full`: PASS in 178s (G0-G11; G12 skipped, no Android emulator image).

## Unsupported / future (missing API)
- Hub process status beyond "it answered": `/health` / `server:status` are not surfaced as a
  separate hub state chip; a client-visible hub status field would make this explicit.
- Global command feed: needs `GET /commands` (cross-device).
- Trends/historical metrics: needs a time-series endpoint.
- Connected-client inventory / network diagnostics: no endpoint.
- Hub display name: ServerInfo.name is the literal "nexus"; no user-set name exists.
