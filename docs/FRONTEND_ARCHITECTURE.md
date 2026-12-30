# Nexus frontend architecture and design system

> **UI-002 (2026-12-25):** the visual direction, typography, motion and dependency sections of this document are superseded by [`design/AIROID_DESIGN.md`](design/AIROID_DESIGN.md) and ADR-0010. The product sections, data rules, client state and screen map below still apply.

**Status:** Accepted for UI-001, 2026-12-24. This document describes the current web client and is subordinate to the SRS, contracts, and accepted ADRs. It governs presentation and client structure; it does not add device or server capabilities.

## Product shape

Nexus is a local-first device hub. The browser is an operations client for the same hub used by Android: it shows the devices, groups, current state, command outcomes, events, hub connectivity, and account capabilities that the existing API exposes. It must remain useful with the internet disconnected. Show only values received from the API or realtime stream; do not create demo telemetry, inferred network health, or historical data that the server does not provide.

The visual direction uses the supplied references for information hierarchy: Linear-like clarity and restrained density, Vercel-like operational status, Home Assistant-like direct device controls, and Grafana-like observability framing. These are design influences, not feature specifications or assets to copy. Keep the existing warm, friendly surface palette with compact, technical content. Dark and light themes share semantic roles. Playful styling belongs in hierarchy and brief feedback; device status, errors, permissions, and command outcomes stay plain and explicit.

## Six product sections and current support

The six sections below describe the intended product information architecture. They do not authorize new APIs or inferred data. “Supported” means the current contracts and routes can render the information; “partial” means the view must stay within the listed data; “future” means do not render it until a contract-backed source exists.

| Section | Current support | Safe product treatment |
|---|---|---|
| **01 Overview** | **Partial.** `/` currently provides the device registry, live state, grouping, and real total/online counts. `/server/info` provides server version, uptime and URLs; events have a cursor-paged endpoint. There is no global command feed or historical metrics endpoint. | Make the overview the operational landing page: device counts and category/group summaries from the device store; hub status and LAN URLs from server info; a small recent-events view from `/events`. Show command activity only when a real command record is available from a device-specific history or event. No guessed health score, trend, chart, or activity count. |
| **02 Device Explorer** | **Supported.** Device list, category/group grouping, device metadata/status, add/edit/delete, discovery, and details exist. | Keep search/filter improvements local to the loaded registry and existing fields. Use clear online/offline/unknown labels and capability-driven controls. Do not infer a degraded device state unless the API provides it. |
| **03 Device Intelligence** | **Partial.** Current reported/desired state, declared capabilities, metadata, per-device command history and server-provided state/status are available. No durable time-series query or device diagnostics API exists. | Emphasize reported versus desired values and command lifecycle. Show read-only sensor values when present. Reserve charts and diagnostics panels until supported historical or diagnostic data exists. |
| **04 Activity Centre** | **Supported with limits.** `/events` provides real event records, filters and cursor paging; per-device command history is available. There is no global commands endpoint or arbitrary time-range query. | Present a readable event timeline and per-device command outcomes. Do not promise a global command log, time-range analytics, or connection history beyond recorded event types. |
| **05 Hub and Network** | **Partial.** `/server/info`, `/health`, `server:status` and the browser's own sync state cover version, uptime, advertised URLs, hub state and this client's WebSocket sync. No connected-client inventory or detailed network diagnostics endpoint exists. | Show hub reachability, uptime/version where returned, LAN URLs, and this browser's live/reconnecting/offline state. Do not imply client counts, signal quality, route diagnostics, or a backend connection inventory. |
| **06 Administration** | **Partial.** Account/session management and admin user management with email invitations exists. There is no general preferences API or adapter-configuration API. | Keep existing account, sessions, users, and invitations. Theme remains a browser-local preference. Label adapter configuration and system diagnostics as future until contracts and endpoints exist. |

Visual composition can borrow the references' strong page headings, quiet navigation, compact operational cards, readable status treatments, and focused device controls. It must keep one source of truth per fact and show an unavailable/empty state where a source does not exist; never substitute decorative sample data.

## Visual brief for implementation agents

Treat the references as four complementary qualities. Do not imitate one product's branding or reproduce screenshots literally.

| Reference quality | Bring into Nexus | Avoid |
|---|---|---|
| Linear: clarity | Clear page title, predictable navigation, crisp type hierarchy, compact metadata, concise labels, restrained separators, obvious primary action. | Excessive monochrome sameness that makes device state or danger hard to see. |
| Vercel: operations | A persistent hub/sync indicator, concise status chips, visible stale/reconnecting conditions, precise timestamps and URLs, dense but scannable summary cards. | Green “all good” decoration when the source is unknown or offline; fabricated deploy-like timelines. |
| Home Assistant: control | Device identity first, capability-native controls, immediate readable desired/reported values, clear pending and confirmed outcomes, useful device/group organization. | A generic tile wall that hides values, an optimistic success state, or controls that ignore capability bounds. |
| Grafana: observability | Evidence-led summaries, compact event rows, explicit time context, useful filters, and a visible distinction between current state and historical data. | Empty chart frames, synthetic line graphs, invented trends, alert counts, or metrics without a contract-backed source. |

### Page composition and visual hierarchy

- **App frame:** use the existing persistent desktop sidebar and compact top bar. The sidebar is quiet and narrow; the selected destination is unmistakable. The top bar reserves its strongest status treatment for this browser's hub sync, with search, theme and account actions secondary. On phones, preserve the current bottom tabs and More sheet; do not compress the desktop sidebar into a tiny unreadable rail.
- **Page header:** start each page with one clear title and, when useful, one sentence describing the task. Put the primary action beside the title on wide screens and directly below it on narrow screens. Secondary filters and grouping controls sit adjacent to the content they affect.
- **Content width:** align page title, overview cards and lists to a shared grid. Use a readable maximum width for forms and account/security tasks. Allow device/event collections to use available width. At 375 px, stack columns and retain comfortable touch targets; never rely on hover.
- **Surface language:** use the warm theme already in `styles.css`, with calm page background, raised cards for grouped content, and a sunken treatment only for nested/read-only details. Prefer thin borders and subtle depth over many floating cards. Use rounded corners consistently; reserve the strongest elevation for dialogs and menus.
- **Typography:** system sans for labels and body; mono only for IDs, URLs, versions and technical values. Headings are short and sentence case. Numeric values align and remain readable without oversized marketing-style typography.
- **Color:** color is a secondary cue. Every state has text; primary color means an available user action, not general decoration. Reserve danger for destructive actions and errors. Do not use green for unknown or stale state. Verify light and dark token contrast.
- **Density:** prioritize scanning. A device row/card should reveal name, type, state label and the most useful current capability without opening details. Deeper metadata stays on the device page. Avoid dashboard filler cards that repeat the same total.
- **Motion:** feedback confirms a real transition, not one that is merely requested. Keep motion short, local and optional. Reduced motion, hidden tabs and failed JS must not hide content or leave loops running.

### Overview landing page blueprint

This is the intended composition for `/` as it evolves from the current device list. Build only the blocks whose backing request succeeds; omit or explain unavailable blocks instead of filling them with placeholders.

1. **Header row:** “Overview”, one-line context such as the hub name only if the API supplies it, plus an “Add device” action. Keep category/group switching available as a device-explorer affordance.
2. **Status summary row:** total devices, online devices, offline devices, and unknown devices only if those counts are derived from the current device store. These are counts, not health scores. Use a small textual hub state from `/server/info`/`server:status`; distinguish server status from this browser's WebSocket sync state.
3. **Main two-column region on desktop:** device collection / category summary receives the wider column; a compact “Hub” card shows only returned version, uptime and URLs, and the current browser sync state. On narrow screens the device collection comes first, then Hub.
4. **Recent activity:** show a few latest real event records from `/events` with type, device when available, and timestamp. Link to the full Events page. Do not label this a command feed unless the displayed records actually represent command outcomes.
5. **Quick controls:** keep controls in device cards only where the capability is writable and the existing command path supports it. Each control shows pending, confirmed or server-rejected feedback. Do not add batch/group commands unless the existing API supports them.
6. **Empty and failure states:** with no devices, lead with a useful Add device action and discovery explanation. If events or server info fail, keep device controls available where safe and show a local, recoverable error for the failed panel. If the hub disconnects, preserve last known data but label it stale according to existing sync state.

### Section-by-section interaction blueprint

- **Device Explorer:** search matches loaded device name, type and existing metadata only. Filters and category/group mode must be removable in one action and keep the active result count truthful. Device cards use the same state vocabulary as detail pages. Add, edit, delete and discovery retain their existing confirmation and server-error behavior.
- **Device Intelligence:** put device name/type/status in the page header. Separate “Reported” (confirmed) from “Desired” (requested/pending) using labels and values, not just color. List capabilities from the device contract; read-only capabilities are not rendered as controls. Show metadata and per-device command history below current state. A sensor value is current unless a real timestamp/history proves otherwise.
- **Activity:** the last hour as a picture, chips (All, Devices, Problems, By people), then lines grouped by day. Technical data only under Details; charts only when Trends is opened. Admins choose who can see it on the network page.
- **Hub and Network:** distinguish three facts visually: hub process status, advertised hub URLs, and this browser's synchronization status. Copy URL actions confirm the copied value. Never expose secrets or claim that another client is connected. A LAN-off state explains why no LAN URL is shown rather than presenting a broken address.
- **Administration:** keep account/security tasks visually calm and separate from admin-only user management. Show permissions and destructive consequences before the action. User and invitation data comes from existing routes; theme is local preference. Adapter configuration/system diagnostics are not clickable placeholders.

### Component and content rules

- Use one consistent badge shape for status, with a text label and optional icon. Avoid status dots as the only signal.
- Buttons describe the action (“Add device”, “Resync now”, “Turn on”) rather than a vague “Go” or icon-only affordance. Icon-only buttons need an accessible name and visible focus.
- Forms use a visible label, inline explanation only when needed, and the server's validation message verbatim. Do not clear input or hide the error on a failed request.
- Event and command rows use stable alignment: primary description, contextual device, time, then result/status. On mobile, wrap into two readable lines rather than horizontal scrolling.
- Loading skeletons should resemble the actual content layout and must not suggest values. Empty state explains the next supported action. Error state names the failed operation and offers retry only when retry is safe.
- Do not use decorative charts, fake avatars, random gradients per device, invented names, seeded sample events, or placeholder controls in production UI.

### Design review checklist

Before calling a visual task complete, review at desktop and 375 px in both themes; keyboard-only and reduced-motion modes; slow/loading, empty, error, stale/offline, pending, success and rejected-command states; admin and member accounts; and the offline scan. Confirm the screen tells the user what is known, what is stale, and what action is available without relying on color or animation. Record any unsupported requested panel as a named future capability with the missing API source; do not silently approximate it.

## Supported stack and dependency policy

| Concern | Current choice | Reason / boundary |
|---|---|---|
| App and routes | React 19, TypeScript, Vite, React Router | Existing app and build path; preserve current route behavior. |
| Server data | TanStack Query and the current API services | Keep server state and cache ownership here. |
| Live state | Existing `RealtimeClient`, version-aware device store, and Zod contract parsing | Preserve subscribe-before-snapshot, boot ID/sequence resync, and separate state/status version guards. |
| Forms | Native form controls and existing validation/error helpers | Keep server validation authoritative; no form library is currently needed. |
| Styling | Plain CSS custom properties and component classes | Supports the existing Vite build and offline bundle without a CSS toolchain migration. |
| Icons | AIROID-owned inline SVG components in `components/icons.tsx` | No CDN or icon dependency; accessible names remain on controls. |
| Motion | Existing Anime.js v4 package and local helpers | Keep animations short, scoped, cleaned up, and disabled or finalized under reduced motion. |
| Charts and tables | None by default | The current contract does not provide historical telemetry for honest charts. Use semantic lists/cards for current devices and events. Add a table/chart package only with a concrete supported data view and a coordinator-approved CCR. |

The workspace is under dependency freeze. Do not add shadcn/ui, Radix, Base UI, Tailwind, Lucide, Motion, ECharts, TanStack Table, React Hook Form, or another package as part of UI work. The current UI uses native/AIROID-owned components and plain CSS. A future dependency proposal must name the specific screen, verify compatibility with the locked Vite/React/offline constraints, quantify the bundle impact, and be approved and applied by the coordinator through the CCR process. A design reference is not permission to copy code or assets; UI-001's PlaySync adaptations are limited to the sources and file map in `plans/FRONTEND_OVERHAUL.md`.

## Screen map

The six product sections map onto the current routes below; they are not six new routes. Authenticated routes are mounted beneath `RequireAuth` and `Layout` in `app/AppRoutes.tsx`:

| User task | Route / page | Data and behavior |
|---|---|---|
| Inspect devices | `/` — `DashboardPage` | Current registry and live state, grouped by category or group; real counts and a useful empty state. |
| Add or discover | `/devices/new` — `AddDevicePage` | Existing profiles, simulator-backed creation, discovery scan and approval/rejection paths. Discovery stays within this page. |
| Control a device | `/devices/:id` — `DeviceDetailPage` | Contract-described capabilities, current/desired values, command lifecycle, device history and server errors. |
| Edit a device | `/devices/:id/edit` — `EditDevicePage` | Metadata, group membership and confirmed delete. |
| Manage groups | `/groups` — `GroupsPage` | Existing group create/edit/member/delete operations. |
| Inspect activity | `/events` — `EventsPage`, titled Activity | Plain sentences from `lib/activity/sentence.ts`, checked against `contracts/fixtures/activity/cases.json` (the table other clients run too). Folding and day groups in `lib/activity/feed.ts`. Shown only where `canSeeActivity` is true; decide from that flag, never from an empty list. No fabricated totals. |
| Connect a phone | `/connect` — `ConnectPage` | Hub addresses and QR only when returned by `/server/info`; QR never contains credentials. |
| Manage own access | `/account` — `AccountPage` | Existing account and session endpoints. |
| Administer the hub | `/admin/users` | Hub owner only: accounts, invitations, hub codes, and the list of networks (names and counts, never devices). |
| Share devices with people | `/admin/user-groups` | Network admins; members are picked from that network. |
| Create an account | `/signup` — `SignupPage` | Only while `signupOpen`; username and password, no email. |
| Join or create a network | `/welcome` — `WelcomePage` | Where an account in no network lands; `?add` for a further network. Pending requests wait here. |
| Run a network | `/networks`, `/networks/:id` | Members leave; admins approve, change roles, remove, rename, delete and make the join code. |

`/login`, `/signup`, `/welcome`, the join and reset links, and first-run setup use the auth scene (`components/auth/AuthScene.tsx`). Forbidden and unknown routes keep their current safe recovery behavior. The Overview may be composed from existing API-backed summaries; do not invent telemetry, a global command feed, network diagnostics, preferences, adapter configuration, or other unsupported capabilities.

## Client state and effects

- Contracts in `contracts/` remain the only source of API and WebSocket shapes. Parse responses through the existing client; UI code does not widen or reinterpret contracts.
- TanStack Query owns request/cache lifecycle. Realtime events are merged through the current store. Do not add a second global state library or duplicate server data in component state.
- Realtime is behaviorally binding: connect and subscribe before taking the device snapshot; merge state only when the incoming state version is newer, status only when the incoming status version is newer, and metadata only when `rev` is newer. A changed `bootId` or sequence gap triggers the existing resync flow. Keep stale, reconnecting, offline and signed-out states visible.
- Commands use the current idempotency key lifecycle. Show pending, succeeded, rejected, failed and timed-out results from the server. Never show optimistic success before the command is confirmed.
- **Networks (contract 2.3.0).** `app/network.ts` holds the pure rules. `useIsHubAdmin()` is the hub's owner (accounts, hub codes, hub networks). `useCanManage(networkId)` asks about one object's network; `useCanManageAny()` asks whether any network in view is administered. Never gate a device or group control on the hub role.
- **The switcher** (`app/networkScope.ts`, remembered per account) filters in one place: `useDevices`, `useGroups` and `useInView`. Read devices and groups through those hooks, never from the store snapshot, when listing them. Event queries send `networkId` and carry it in their key. Anything created sends the chosen network's id (`components/networks/createTarget.ts`).
- **Routing** for an account in no network is decided once, by `belongsOnWelcome` (used by `auth/NetworkGate.tsx` and the sign-in redirect).
- **Codes** are entered through `components/networks/CodeInput.tsx` (one real input) and shown once through `IssuedCode`. They live in component state: never in a query or mutation cache, URL, storage, log or QR code. Call the client directly for requests that carry or return one, not `useMutation`.
- **Membership changes** are watched in `app/membershipNews.ts`: it says what happened and drops cached answers for a lost network.
- Roles only control presentation. The server remains the authorization boundary and its error text is shown without implementing business rules in the client.
- Browser storage is optional and guarded. A storage failure must not block sign-in, theme selection, navigation, or use of the hub.

## Design-system rules

- Use semantic tokens in `styles.css` for page/surface layers, text/muted text, borders, focus, primary action, success, warning, danger, informational and unknown status. Components consume tokens instead of hard-coded palette values.
- Theme selection is explicit and persisted by the existing guarded theme provider; before a choice, follow the operating-system preference. Both themes must keep text and focus contrast readable.
- Status always has a text label in addition to color or an icon. Controls have a visible label, accessible name, keyboard focus, and disabled/pending explanation where needed.
- Use responsive layouts that keep device identity, status, capability values, and primary actions usable at 375 px. Avoid horizontal page overflow; keep desktop density calm and information-first.
- Respect `prefers-reduced-motion`. Never make content initially invisible while waiting for JavaScript. Animation cleanup follows the existing `useAnime` ownership model.
- Dialogs and command palette support Escape, focus placement and return, keyboard navigation, and readable names. Destructive actions require an explicit confirmation.
- Use bundled system fonts, local CSS, and inline SVG only. No runtime network fetches, CDN fonts, remote images, or externally hosted icons.

## Verification and extension path

For web changes run the checks on the task card and preserve the root gates. UI changes must cover relevant loading, empty, error, permission, pending and disconnected states with requirement IDs in test names. Use Playwright for real-server flows and offline asset behavior; do not weaken existing assertions.

Before starting a new UI task, inspect the live route and its existing component/tests. Then update the screen map and task card with exact allowed paths, dependencies, acceptance criteria, and tests. If a requested view needs backend data or a new package, write a CCR and stop that dependent implementation until the coordinator resolves it. Do not modify contracts, backend rules, Android behavior, dependency lockfiles, or verification scripts as a frontend change.
