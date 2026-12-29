# ADR-0015 — User groups and device-group access

**Status:** Accepted (owner decision 2026-12-26: "user groups with access"). Builds on ADR-0011, where device groups are exclusive, and on ADR-0014 accounts.

> **Superseded in part by [ADR-0016](ADR-0016-networks-open-signup-access-codes.md) (Wave 7).** (1) "**Admins** see and manage everything" (Model), and the admin-only management, discovery, provisioning and event rules in "Model", "Enforcement" and "Contract": "admin" now means admin of the network that owns the object; the hub owner sees only networks they belong to. (2) User groups, grants and ungrouped devices are scoped to one network. (3) In "Default on migration", the upgraded "Everyone" group is unchanged; new networks get an "Everyone" group that adds new members and grants new device groups automatically. The single access module, 404 for hidden objects and realtime filtering still apply.

## Model

- A **user group** is `{ id, name, description?, userIds[], deviceGroupIds[] }`. A user may be in several user groups, and a device group may be granted to several user groups. Each grant gives **control** over the device group: see it, see its state and events, run commands and group actions. Only admins **manage**: creating, renaming or deleting device groups, moving devices, registering or removing devices, provisioning, and user groups.
- **Admins** see and manage everything.
- **Members** see only devices in device groups granted to at least one of their user groups. **Ungrouped devices are admin-only.** This is documented in the UI: "Ask an admin to add this device to a group you can use."
- **Default on migration.** A user group "Everyone" is created holding every existing member, and granted every existing device group, so no one loses access on upgrade. Admins can then narrow it.

## Enforcement (server side, never only in the UI)

- **One function.** A single `access.visibleDeviceIds(session)` (cached per request) and `access.canControlGroup(session, groupId)` / `access.canManage(session)`, used by every route: devices, state, commands, group commands, groups, events, history, discovery (admins only) and provisioning (admins only).
- **Hidden devices.** A device outside a member's access answers **404**, not 403, so its existence is not revealed. Lists are filtered. Events are filtered by the device they belong to; server events are admin-only.
- **Realtime.** Each WebSocket session gets only the events for devices and groups it can see. When an admin changes a user group or a device moves group, the affected sessions get an `access.changed` message and must resnapshot, while devices that became invisible are removed from the client stores.
- **Management routes.** These become admin-only where they were open to members: group CRUD, membership changes, device create, update and delete, and moves. ADR-0012's routes are included.

## Contract (folded into 2.0.0 with ADR-0014)

- **Schemas.** `UserGroup`, plus Create, Update and SetMembers / SetGrants request schemas.
- **Routes.** `listUserGroups`, `createUserGroup`, `updateUserGroup`, `deleteUserGroup`, `setUserGroupMembers` and `setUserGroupGrants`, all admin-only.
- **Session info.** `GET /auth/session` gains `access: { admin: boolean, deviceGroupIds: string[] }`, so clients can hide what they can't use.
- **Realtime.** New realtime message `access.changed`.

## Tests

- A matrix test: members of different user groups see exactly their devices across every route, including 404s for hidden ids.
- Realtime filtering, and resnapshot on `access.changed`.
- The migration creates "Everyone".
- The security sweep, extended to run as a member: every management route answers 403.
