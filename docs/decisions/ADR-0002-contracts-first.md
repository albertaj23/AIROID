# ADR-0002 — Contracts-first, generated artefacts, extra top-level packages
**Status:** Accepted (H1, 2026-12-23)

## Context
Web and Android are built in parallel with the backend (SRS §14.4). Hand-kept API documents drift.

## Decision
- A `contracts/` package of zod schemas is the single source of truth for REST bodies, WS events, errors and IDs.
- Generated and committed: `generated/openapi.json`, `generated/json-schema/*`, `docs/API_SPECIFICATION.md`. Gate G5 regenerates them and fails on any diff.
- `fixtures/` holds golden examples. They are validated in TypeScript and round-tripped through the Java DTOs. They also feed the web mocks (MSW) and the Android mocks (MockWebServer).
- `CONTRACT.lock` (sha256 of `generated/`) can change only through a CCR handled by the coordinator.
- A `harness/` package holds the cross-package smoke, E2E, chaos and load suites.
- Both packages are additions to the SRS §17 layout.

## Consequences
- Clients can't drift from the server without a red gate.
- Android DTOs are written by hand, to match the plain-Java style, but they are checked by the fixture round-trip tests.
