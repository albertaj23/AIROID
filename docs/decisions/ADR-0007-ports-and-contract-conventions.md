# ADR-0007 — Synchronous repository ports and contract conventions
**Status:** Accepted (Wave 1, coordinator)

## Context
Wave 1 had to fix how modules reach persistence, and how JSON shapes behave across TypeScript and Java, before parallel work starts.

## Decision
1. **Repository ports are synchronous.** better-sqlite3 is synchronous, and a sync API lets `Repositories.transaction()` span several repositories, so a state change and its version bump commit together. The ports live in `backend/src/core/repositories.ts`. A future async store (e.g. Postgres for a cloud tier) would get its own ports.
2. **One shared contract suite** (`backend/tests/contract/repositories.contract.ts`) defines repository behaviour. The in-memory implementation passes it now; the SQLite implementation (BE-001) must pass it unchanged.
3. **List ordering and paging:**
   - Events and commands are newest-first, paged by the id of the last item (ULIDs are time-ordered).
   - Devices come in registration order; groups by name.
   - `groupIds` and `deviceIds` are sorted by id.
4. **JSON conventions** (both clients rely on them):
   - Optional fields are **absent, never `null`**.
   - Request bodies are strict: unknown keys get 400 `VALIDATION_FAILED`.
   - Response objects may gain fields at any time; clients must ignore unknown fields and unknown WS message types.
   - Timestamps are ISO-8601 UTC with milliseconds; ids are prefixed ULIDs.
5. **Discovery candidates live in memory.** They are transient; approving one creates a persistent device. No table is needed in the MVP.
6. **Simulator profiles come from the server** (`GET /simulator/profiles`). Clients build "add device" forms from them and never hard-code capability sets.

## Consequences
The SQLite and in-memory stores are interchangeable in tests. Clients written against the fixtures keep working as the server adds fields.
