# ADR-0020 — Who can see activity, and who did it

**Status:** Accepted (owner approved Wave 8 phase 1). **Supersedes in part:** ADR-0015 (every member sees the activity of the devices they can use) and ADR-0016 (the same, per network). Plan: `docs/plans/WAVE8_PLAN.md` §6. Contract 2.4.0 and migration 0009; enforcement is phase 2 (BE-019).

## Context

Activity shows when a home is busy or empty. Network admins want to decide who sees it, without being able to hide what happened from each other.

## Decision

- **D7. A switch per network:** **Everyone** (`members`), **People I choose** (`chosen`, a switch beside each member) or **Only admins** (`admins`). Admins always can. Recording always stays on. Upgraded and new networks start as `members`.
- **The server decides,** for events, command history and anything built on them. Clients read `canSeeActivity` and only hide what they may not use.
- "Everyone" keeps ADR-0015's rule: members see events only for devices they can use.
- A change applies at once, to open pages too, and is recorded in account activity.
- Live device state is not activity: people still see and control their devices.
- **D8. Who did it.** Commands and events store the actor's account id from the upgrade on. There is no foreign key, so history outlives the account; the name is shown while it exists.

## Until it is enforced

The hub refuses `activityAccess` and `canSeeActivity` in requests ("not available"), so no admin can believe activity is restricted when it is not.

## Consequences

- Older rows have no actor.
- The hub owner can read the database whatever the switch says (ADR-0016).
