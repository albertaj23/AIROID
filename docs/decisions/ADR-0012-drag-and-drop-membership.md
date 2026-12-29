# ADR-0012: Drag-and-drop group membership

**Status:** Accepted (owner request, 2026-12-26, Wave 5D). Builds on ADR-0011, where groups are exclusive and joining a group moves the device out of its old one.

## Context

The owner wants to build groups by dragging devices instead of filling in forms. A device should go into a group by drag and drop, come out of one the same way, and move between groups directly.

The current API only replaces a group's whole member list (`PUT /groups/:id/members`) or changes one device's groups (`PATCH /devices/:id`). Both work, but they have two problems for drag and drop:
- A drop has to send the target group's whole member list.
- Two people dragging into the same group at once overwrite each other.

## Decision

### API (contract 1.4.0, additive)

| Route | Body / params | Answer | Meaning |
|---|---|---|---|
| `POST /groups/:id/members` (`addGroupMembers`) | `AddGroupMembersRequest { deviceIds: DeviceId[1..256] }` | `200 GroupMembershipChange` | Adds the devices. A device already in another group is moved here; one already in this group is left alone. The group's other members are untouched. |
| `DELETE /groups/:id/members/:deviceId` (`removeGroupMember`) | `GroupMemberParams { id, deviceId }` | `200 GroupMembershipChange` | Takes the device out; it becomes ungrouped. `404 NOT_FOUND` if the group is unknown or the device is not a member. |

`GroupMembershipChange = { group: Group, moved: MovedDevice[] }`, where `MovedDevice = { deviceId, fromGroupId?, toGroupId? }`. `moved` lists only the devices whose group actually changed, sorted by device id. Clients use it to offer **Undo**.

- **Unknown device ids → 400.** In `addGroupMembers` they are `400 VALIDATION_FAILED` listing the ids, and nothing changes. This matches `setGroupMembers`.
- **Same side effects as ADR-0011.** For each moved device:
  - its `rev` is bumped and `device.changed` is published;
  - `group.changed` is published for the target group and for every group a device left;
  - `device.moved` is logged.
- **Concurrency.** Each call is one transaction and changes only the devices named in it, so concurrent drops into the same group no longer overwrite each other. If two people move the *same* device at once, the last write wins, and every client converges through `group:changed` / `device:changed`.
- **Kept routes.** `PUT /groups/:id/members` and `PATCH /devices/:id` stay as they are for forms and pickers.

### Interaction

- **No confirmation dialog on a drop.** Dragging a device onto a group is the confirmation. Instead, a toast says "Moved **Hall light** to **Living room** · Undo" for 8 seconds. Undo moves the device back: `addGroupMembers` on the old group, or `removeGroupMember` when it came from Ungrouped.
- **Picker-based moves keep their confirmation.** Add/Edit device and the member editor still ask "Move X from A to B?" (ADR-0011), because there the move is a side effect of a form.
- **Ungrouped zone.** Dropping on Ungrouped removes the device from its group.
- **New group zone.** Dropping on "New group" asks for a name, then creates the group with the dragged devices (`createGroup` with `deviceIds`, which moves them).
- **Several devices at once.** Users can select several devices (checkbox, or Shift/Cmd-click) and drag them together. One `addGroupMembers` call moves them all.
- **No new web dependency.** The web uses a small in-house pointer-events engine:
  - it works with mouse, touch and pen;
  - it has full keyboard support: Space picks up, arrow keys and Tab move between drop zones, Space drops, Escape cancels;
  - it announces every step in a polite live region;
  - with reduced motion, there is no flying and the drop is instant.

  Android uses the platform's own drag and drop, plus accessibility actions "Move to…".
- **Overview Arrange mode.** On the Overview, an "Arrange" toggle switches Objects from controls to draggable items. Dragging an Object normally changes its value (for example brightness), so drag-to-move only works while arranging.
- **Optimistic UI.** The drop shows immediately. If the call fails, the device goes back and the error is shown.

## Consequences

- Contract 1.4.0 is additive only. Web, Android, the harness security sweep and the fuzzing all cover the new routes, because they are generated from the contract.
- ADR-0011's "always confirm a move" now applies only to form-driven moves. Drops use Undo instead.
