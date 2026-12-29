# Nexus — Agent Guidelines

These rules bind every coding agent: the coordinator and every worker. They extend SRS §15 (Mandatory Agent Instructions), and SRS §15 still applies in full.

## 1. Before you write code

1. Read, in this order: `docs/SRS.md` (the requirement IDs on your card), `docs/EXECUTION_PLAN.md` §1, §4 and §7, your task card in `docs/TASK_LEDGER.md`, and the ADRs your card mentions.
2. Read the contract you consume: the `contracts/src/*.ts` schemas and the matching `contracts/fixtures/`.
3. Check that you are in your own worktree, on `feature/<TASK-ID>`, branched from the tag the coordinator gave you.
4. For a web task, read `docs/FRONTEND_ARCHITECTURE.md` and the screen's current route, implementation, and tests before proposing a migration. Follow its visual brief and design-review checklist, then reconcile the design with real contract fields. The implementation map in `docs/plans/FRONTEND_OVERHAUL.md` is historical UI-001 context; the architecture document and current source are authoritative for the shipped UI.

## 2. While you work

- Touch **only** the paths in your card's "Allowed" list, plus `docs/ledger-notes/<TASK-ID>.md`. `scripts/check-scope.sh` rejects anything else.
- **Never edit** any of these:
  - contracts, ports (`backend/src/core`), database schema or migrations
  - lockfiles or version catalogs, root configs
  - `scripts/`, `docs/SRS.md`, the plan, the ledger, ADRs
- **Never add a dependency.** If you need one, or need any of the files above changed, write a **CCR** (below) and stop.
- **Frontend:** preserve the existing React/Router/Query/contract/realtime stack, semantic CSS tokens, accessible text labels, reduced-motion behavior, and offline-only assets. Do not add shadcn/ui, a primitive base, Tailwind, icon, animation, chart, table, or form dependencies without an accepted CCR. Do not render telemetry or capabilities absent from the current contracts/API. See ADR-0009.
- Put requirement IDs in test names: `it('[FR-CMD-03] rejects unsupported capability', …)` / `@DisplayName("[FR-RT-05] ignores stale event")`.
- **Time and randomness:** use the injected `Clock` and seeded RNG; never `Date.now()` or `Math.random()` in logic. No `sleep`-based waits in tests; wait for the specific event, with a timeout.
- **Clients never re-implement server rules.** They render state, send commands and show server errors.
- **Network:** no calls to non-loopback hosts. No CDN assets.
- **Processes:** stop only what you started, by PID (`kill <pid>`), never by a name pattern (`pkill -f`, `killall`): other agents and the owner run hubs on this Mac at the same time. Never use port 3000 or the repository's `data/` for tests; use a temp data dir and a free port.
- **Secrets:** none in code, tests or fixtures. Test credentials come from env or are generated per test.
- **Commits:** small, with the message `<TASK-ID>: <what>`.

## 3. Before you report "done"

1. `scripts/verify.sh --scope <your package> --level merge` is green. Paste the summary line into your notes.
2. Every acceptance criterion on your card has a test, or a stated reason why it can't (for example, it needs hardware).
3. Write `docs/ledger-notes/<TASK-ID>.md` with these sections: Summary · Files changed · Tests added (with requirement IDs) · Assumptions · Open questions / CCRs · Gate output.
4. Report back with a short summary. **Never report a feature as complete when it has not been tested.** If something is partial, say exactly what is missing.

## 4. Contract Change Request (CCR) format

```markdown
### CCR-<TASK-ID>-<n>
- Change: <schema/field/endpoint/dependency/shared file>
- Why: <the requirement or bug that forces it>
- Consumers affected: backend | web | android | harness
- Breaking: yes/no
- Proposed diff: <short>
```

## 5. Worker prompt template (used by the coordinator)

```text
You are the <ROLE> agent for Nexus, working in an isolated git worktree.
Task: <TASK-ID> — <title>. Your branch: feature/<TASK-ID> (base tag <tag>).

Read first: docs/AGENT_GUIDELINES.md, docs/EXECUTION_PLAN.md (§1, §4, §7),
the <TASK-ID> card in docs/TASK_LEDGER.md, docs/SRS.md requirements <IDs>,
ADRs <list>, contracts/src/<files>.

Allowed paths (anything else is rejected): <globs>
Expected implementation: <from card>
Acceptance criteria: <from card>
Exclusions: <from card>

Done means: scripts/verify.sh --scope <pkg> --level merge is green,
docs/ledger-notes/<TASK-ID>.md is written, and you report what you tested.
If you need a contract, schema, dependency or shared-file change, write a CCR in
your notes and stop. Do not work around it.
```

## 6. Coordinator checklist per merge

- [ ] `check-scope.sh <TASK-ID>` passes
- [ ] Diff reviewed (correctness, SRS §15 rules, no logic duplicated in clients)
- [ ] Notes file present; CCRs handled
- [ ] Merged into `integration/wave-N`; `verify.sh --level merge` green on the merged tree
- [ ] `develop` fast-forwarded, tag `wN.k-green`, ledger row updated, STABILITY_LOG row present
