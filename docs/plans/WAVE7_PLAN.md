# Wave 7 plan: motion, open sign-up, and networks with access codes

**Status:** Proposed 2026-12-28. Written for implementation agents (Sonnet). Task cards: `docs/TASK_LEDGER.md`, "Wave 7". Base: `main` at `sec-r12-green` (`19728b2`), contract 2.1.0.

**What the owner asked for:**
1. **Lenis**: smooth scrolling everywhere, natural "page turning", and Apple-style control of many devices.
2. **GSAP**: expressive but minimal sign-in and sign-up pages, and GSAP moments on the home page (Overview).
3. **Vanta**: animated, designer-looking backgrounds.
4. **Accounts**: anyone may sign up. Creating a network needs a special access code, and makes you admin of *that network only*. Joining someone else's network needs that network's code, verified by the hub.
5. All of it without breaking the current structure or weakening security.

**How to use this file.** Read §1–§3, then your card in §8 and the sections it names. Every decision is made here. If the code contradicts this plan, stop and write a CCR (`docs/AGENT_GUIDELINES.md` §4).

---

## 1. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Two kinds of code.** A **hub code** (from the hub's owner, one use, 24 h) lets a signed-up user create one network. A **join code** (from a network's admin) lets a user join that network | This is how we read "a special access code to create, a verified code to join". It also makes open sign-up safe: a guest on the Wi-Fi can make an account, but it reaches nothing |
| D2 | A valid join code admits at once. Each network has a switch, **"Approve new members"**, off by default | The code is the proof. The switch is for anyone who wants a second check |
| D3 | **Admin becomes per network.** The hub owner still manages accounts and the hub, but no longer sees devices in networks they don't belong to | "Can only create an admin network for himself" is only true if networks are really separate |
| D4 | In a **new** network, members can control every device group unless the admin narrows it. The existing hub's access rules do not change on upgrade | Joining should work straight away; upgrading must not widen anyone's access |
| D5 | GSAP is added for two jobs only (§4). Motion and Anime.js keep everything they own today | Rewriting working animation is risk without benefit |
| D6 | Vanta runs only on signed-out and onboarding screens | It is a full-screen WebGL shader. Behind live device data it costs battery and hurts legibility |

D1–D4 replace two earlier decisions, which FND-001 must record in ADR-0016: "not open sign-up" (ADR-0008) and "admins see and manage everything" (ADR-0015).

---

## 2. Facts measured for this plan (2026-12-28)

Tested in Chrome under the hub's exact CSP, with zero CSP violations for all three libraries.

| Item | Result | Consequence |
|---|---|---|
| Initial JS today | 242.4 KB of 260 KB gzip | None of the new libraries may be in the entry chunk |
| `lenis` 1.3.32 (MIT) | 6.8 KB; 8.5 KB with `lenis/snap` | Lazy, after first paint |
| `gsap` 3.15.1 | Core 27.1 KB; with SplitText + DrawSVG 31.7 KB; everything this plan uses (SplitText, DrawSVG, Flip, ScrollTrigger) 58.9 KB; the auth part alone 41.3 KB | Lazy; import only the plugins used |
| GSAP licence | Free, commercial use included, but **not open source** (Webflow's licence). It forbids visual animation-builder tools that compete with Webflow | Fine for AIROID. Record it in ADR-0017 |
| `vanta` 0.5.24 (MIT) | Last release September 2022, but works with `three` 0.188.0 | Pin exact versions; isolate behind one wrapper |
| Vanta fog + the 9 `three` classes it needs | 135.3 KB (whole `three`: 192 KB) | Fits the 230 KB lazy limit. Import `three` classes by name |
| Vanta colours with current `three` | Too dark and red, unless `ColorManagement.enabled = false` | Set it in the Vanta chunk |
| Vanta `destroy()` | **Leaks its WebGL context.** 24 mounts gave 8 "too many contexts" warnings; none after also calling `renderer.dispose()` and `renderer.forceContextLoss()` | The wrapper must do both |
| `window.scrollTo` while Lenis is gliding | **Ignored.** Asked for 100, ended at 3599. `lenis.scrollTo(100, { immediate: true, force: true })` ended at 100 | Every programmatic scroll goes through one helper (§3.2) |
| SQLite table rebuild inside a migration transaction | **Deletes all child rows** (`foreign_keys = ON`, `ON DELETE CASCADE`) | Never rebuild `devices`, `users` or the group tables. Add nullable columns (§5.3) |

Exact pins: `lenis@1.3.32`, `gsap@3.15.1`, `vanta@0.5.24`, `three@0.188.0`, dev `@types/three` (matching). Do not add `@gsap/react`: `gsap.context()` in one hook is enough. No other packages.

---

## 3. Smooth scrolling and page turning (Lenis)

### 3.1 Behaviour

- Wheel and trackpad scrolling on the page glides (`lerp: 0.1`). Touch and keyboard scrolling stay native: phones already do this better, and assistive technology relies on it.
- **Reduced motion** (OS setting or the in-app toggle, which Lenis can't see): Lenis is not created at all. Switching the toggle destroys or creates it live.
- Inner scrollers (menus, lists, sheets, the command palette, the journey strip) scroll natively: `allowNestedScroll: true`.
- While a dialog or sheet is open, the page behind does not scroll.

### 3.2 One owner: `web/src/lib/scroll.ts`

```ts
export function scrollToY(y: number, o?: { smooth?: boolean }): void;
export function scrollToElement(el: Element, o?: { smooth?: boolean; offset?: number }): void;
export function scrollByNow(dx: number, dy: number): void;   // drag auto-scroll
export function lockScroll(): () => void;                    // counted; returns release
export function onScroll(fn: () => void): () => void;        // for ScrollTrigger.update
export function attachLenis(l: LenisLike | null): void;      // only SmoothScroll.tsx calls this
```

With no Lenis attached, each helper falls back to the native call used today, so tests, reduced motion and a failed chunk behave exactly as now. `components/shell/SmoothScroll.tsx` loads Lenis lazily after first paint, as `ambient/Decor.tsx` does, and renders nothing.

Replace every direct call, keeping its behaviour:

| File | Call |
|---|---|
| `components/shell/ScrollRestoration.tsx` | restore, `#anchor`, top (all immediate) |
| `components/overview/useFocusSheet.ts`, `pages/DashboardPage.tsx` | keep position after a URL change (immediate) |
| `pages/DashboardPage.tsx` `toExplorer`, `components/overview/StageDock.tsx` `toTop` | smooth |
| `components/dnd/controller.ts` | `window.scrollBy` auto-scroll |

Leave `scrollIntoView({ block: 'nearest' })` inside lists alone. Call `lockScroll()` in `SheetShell.tsx` and `ConfirmDialog.tsx`.

CSS: `html.lenis { scroll-behavior: auto }`. Do not import `lenis.css`: its `overflow: clip` while stopped removes the scrollbar and shifts the layout.

An ESLint `no-restricted-properties` rule bans `window.scrollTo` and `window.scrollBy` outside `lib/scroll.ts`.

### 3.3 Page turning

| Where | What happens | Owner |
|---|---|---|
| Changing page from the rail | The new page slides in from the direction you moved in the rail: a later item from below, an earlier one from above (24 px, 280 ms). It is fully opaque throughout (design §2.4) | Motion, `RouteTransition.tsx` |
| Device page | "Previous" and "Next" device in the same group, also with `[` and `]`; slides sideways (32 px) | Motion |
| Overview, Stage to Dock | Dropped after testing (CCR-UI8-01-1): `lenis/snap` settled at the wrong end | — |
| Rooms (§3.4) | Sideways pages, one per group | Native CSS scroll-snap |

### 3.4 Rooms: control many devices quickly

A second view of the Overview Stage, at `/?room=<groupId>`, with an "All / Rooms" switch. The interaction idea is a home-control app: one page per room, large tiles. The look stays Lumen Field; do not copy Apple's visuals or icons.

- One page per device group, in Stage order, plus "Ungrouped" for network admins. Swipe, trackpad, arrow keys or the name pills change page. Use `scroll-snap-type: x mandatory` on the room strip only.
- **Header:** room name, "3 of 5 on" (real state), and the existing group actions (All on, All off).
- **Tiles:** the device Object, its name and its real state. Tap toggles power through the existing command path. For a device with a writable `brightness` or `volume`, dragging the tile's fill sets it, sending on release. "More" opens the existing Focus sheet.
- Tiles reuse `PowerToggle`, `AdaptiveSlider` and `useCapabilityCommand`. **No new command code.** Pending, failed and offline look as they do elsewhere (design §3.4).
- Keyboard: the strip is a labelled region, pills are `role="tab"`, and each tile's fill is a real slider.

---

## 4. GSAP and Vanta

### 4.1 Who animates what (add to design §7)

| Library | Owns |
|---|---|
| Motion | Unchanged: layout, `layoutId`, Stage to Dock, sheets, route changes |
| Anime.js | Unchanged: Objects, Iris, Pulse, `countUp`, `shake` |
| **GSAP** | Only (a) the auth scene and onboarding, (b) the Overview pieces in §4.4 |
| **Lenis** | Page scroll position |
| **Vanta** | The background canvas on signed-out and onboarding screens |

Never put two of these on the same element. Where GSAP takes something over, delete the old animation in the same commit.

`web/src/lib/gsap/` holds the only GSAP imports: `auth.ts` (core, SplitText, DrawSVG, Flip), `overview.ts` (core, SplitText, ScrollTrigger, Flip) and `useGsap.ts` (dynamic import plus `gsap.context()`, reverted on unmount). Under reduced motion the chunk is never loaded.

**Never hide what is already painted.** These chunks arrive after first paint, so an opacity-0 start would make content flash. Text and form content animate by transform or mask only. Decorative shapes may fade. Every entrance ends within 900 ms and is forced to its end state by a timer (as `finishBy` does in `lib/motion.ts`), because background tabs stop animation frames.

### 4.2 The auth scene: "First light"

**Idea.** The hub is a lantern in the dark. Signing in lights the house.

```
desktop ≥ 1024 px                                    phone
┌──────────────────────────────────┬──────────────┐  ┌──────────────┐
│  slow ember/ink fog (Vanta)      │              │  │ fog, Iris    │
│        ◉ Iris                    │  Sign in     │  │ headline     │
│  "Welcome back."                 │  [Username ] │  ├──────────────┤
│                                  │  [Password ] │  │ Sign in      │
│   ⌂ lamp  plug  dial  speaker    │  ( Sign in ) │  │ [         ]  │
│  ───────── floor line ─────────  │  New? Sign up│  │ ( Sign in )  │
└──────────────────────────────────┴──────────────┘  └──────────────┘
```

`components/auth/AuthScene.tsx` is one parent route around `/login`, `/signup`, `/join/:token` and `/reset/:token`, so the fog and Iris never restart between them. The device outlines are plain unlabelled line drawings, `aria-hidden`; they must not look like real devices (design §2.3).

| Moment | What moves | Length |
|---|---|---|
| Arrive | Floor line draws, outlines draw one after another, headline words rise from behind a mask, card slides up 16 px (always visible) | ≤ 900 ms |
| A field is filled in | One outline lights up. Clearing the field dims it | 280 ms |
| Password focused | The Iris closes its lids (exists already, Anime.js) | — |
| Submitting | A small light runs along the floor line until the hub answers | loop |
| Success | Every outline lights and the fog brightens. Navigation is **not** delayed more than 450 ms | ≤ 450 ms |
| Refused | The lights go out; the existing shake and error text | 360 ms |
| Sign in ⇄ Sign up | The card reshapes with Flip; the headline changes | 520 ms |

Restraint: one headline, one card, one accent (ember), no cursor trails, no parallax on the form. Keep today's texts and labels (`Sign in to AIROID`, `Username`, `Password`), because existing tests and password managers rely on them. Real `<form>` elements, `autocomplete` values and focus order stay as they are.

### 4.3 Vanta wrapper: `components/ambient/FogBackdrop.tsx`

- Effect: **FOG** (`vanta/src/vanta.fog.js`), passing `THREE` with only the classes it needs: `WebGLRenderer, Scene, Camera, Vector2, Vector3, Color, Mesh, ShaderMaterial, PlaneGeometry`. Set `ColorManagement.enabled = false`.
- Starting values (tested): `baseColor --ink-0`, `midtoneColor #1a2a33`, `highlightColor --ember`, `lowlightColor --phosphor`, `blurFactor 0.55`, `zoom 0.8`, `speed 0.6`, `scale 3`; mouse, touch and gyro controls off. Read colours from the CSS tokens and rebuild on theme change. Daylight needs its own mid-tone.
- A scrim between fog and text keeps contrast at the levels in design §3.5. The form card is at least 86 % opaque.
- **Unmount:** keep a reference to `renderer`, call `destroy()`, then `renderer.dispose()` and `renderer.forceContextLoss()`.
- **Do not start it** with reduced motion, Calm Field, `prefers-contrast: more`, forced colours, Data Saver, 4 or fewer CPU cores, or no WebGL. The existing Field shows instead. If the first 60 frames average more than 24 ms, remove it and show the Field.
- While fog runs, the Field's motes stop (`data-field="off"` on `<html>`, read by `AmbientField.tsx`): one moving background at a time.
- Vanta adds `window.VANTA` and `Number.prototype.clamp`. Import it nowhere else.

### 4.4 GSAP on the home page (Overview)

| Piece | Effect | Replaces |
|---|---|---|
| Greeting | Words rise once per page load (SplitText, `aria: 'auto'`). Motion still fades its parent on scroll, so animate the inner spans only | nothing |
| Status ring, Hub card, Recent activity | Slide up 24 px when first scrolled into view (`ScrollTrigger.batch`), only if below the fold at load | nothing |
| Device cards when changing Category/Group, "Show" or search | Cards glide to their new places (Flip), at most 24 animated | `enterUp` on `.device-card` in `DashboardPage.tsx`: delete it |

`ScrollTrigger` must not pin, and must not touch `.hero`, `.stage-wrap` or `.dock-slot`. Overview CLS stays ≤ 0.02.

---

## 5. Open sign-up and networks

### 5.1 How it works for people

1. **Sign up:** username and password, from any device that can reach the hub. The account starts with no network and can see nothing.
2. **Welcome screen**, two choices:
   - **Join a network:** type the join code. The hub checks it and shows *whose* network it is ("Priya's home, admin priya"). You confirm, and you're in, or waiting for approval.
   - **Start my own:** type a hub code and a name. You become its admin and get a join code to share.
3. **In several networks:** a switcher in the status capsule, shown only when there are two or more.
4. **The first person on a new hub** still sets it up (setup code unless on the hub computer). They become hub owner and admin of a first network, "Home".
5. Email invitations and Google sign-in keep working.

Device groups ("Kitchen") are not networks. A network admin creates them freely, with no code.

### 5.2 Roles

| Can | Hub owner (`users.role = admin`) | Network admin | Network member | No network |
|---|---|---|---|---|
| Manage accounts, hub codes, hub settings | yes | no | no | no |
| Add, remove, group and provision devices; user groups; join code; members | only in networks they administer | own network | no | no |
| See and control devices | only in their networks | all in own network | granted device groups | nothing |
| See a list of all networks (name, admins, counts) | yes | no | no | no |
| Name a new admin for a network whose admins are all gone or disabled | yes, logged | no | no | no |

**Honest limit:** the hub owner owns the computer, the database and password resets, so they could get into any network if they set out to. D3 gives privacy by default, not protection from the hub's owner. Say this on the hub owner's network list and in ADR-0016.

Making someone a hub admin (`updateUser` role) no longer gives them any devices. An account without an email address can only have its password reset by the hub owner; the sign-up page says so.

### 5.3 Data (migration 0008)

New tables:
- `networks` (id `net_…`, name, `approve_joins`, created/updated).
- `network_members` (network, user, role `admin|member`, status `active|pending`, joined at; primary key network + user).
- `access_codes` (id, kind `hub|join`, `network_id` null for hub codes, `code_mac` unique, created by, expires at, max uses, uses, revoked at).

New columns, all `text REFERENCES networks(id)` and **nullable**: `devices`, `device_groups`, `user_groups`, `device_events`, `account_events`. Also on `user_groups`: `auto_add_members` and `auto_grant_groups` (integer, default 0). On `users`: `unused_expires_at` (nullable), set to 7 days at sign-up and cleared by the first join, join request, network created or Google link. Only accounts with a value in it are ever cleaned up.

The in-memory repositories (`backend/src/core/memory/index.ts`) must follow the same rules, including the cross-network refusals, or unit tests will pass on behaviour SQLite rejects.

Rules for the migration:
1. **Only `ADD COLUMN`, `CREATE` and `DROP INDEX`. Never a table rebuild:** §2 shows it deletes capabilities, state, UDP keys and memberships. If `drizzle-kit` generates `__new_…` tables, change the schema until it doesn't. SQLite also refuses `NOT NULL` plus a reference in `ADD COLUMN`; that is why the columns are nullable.
2. Always create "Home" (`net_00000000000000000000000001`), also on a new hub, where the first account becomes its admin. Move every existing device, group, user group and event into it. Active and invited hub admins become its admins; every other user becomes an active member.
3. Existing user groups keep both `auto_…` flags at 0, so nobody's access changes. New networks get an "Everyone" group with both at 1 (D4).
4. Group and user-group names become unique **per network** (drop the old unique index, create one on `network_id, name`). A global name check would reveal other networks' names.
5. Triggers refuse a null `network_id` on devices and both group tables, and refuse a `device_group_members` or `user_group_grants` row that crosses networks. A second line of defence behind the code.
6. Before applying pending migrations to an existing file, `openDatabase` writes a copy with `VACUUM INTO nexus.db.before-0008` (mode 0600) and says so in the log.

### 5.4 Codes

- 10 Crockford characters from `generateOneTimeCode()`: 50 random bits, shown as `ABCDE-12345`, normalised by the existing `normaliseCode`.
- Stored only as `HMAC-SHA256(key, kind + ':' + code)`. The key is derived with HKDF from the hub's existing secret key (`modules/udp/keys.ts`; move its loader to `core/`), so a stolen database alone can't be searched for codes.
- The code is returned **once**, when it is made. Later calls return only expiry and uses left. Never put a code in a URL, QR code, log, or account event.
- Hub code: 1 use, 24 h. Join code: 10 uses, 7 days by default. One active join code per network; making a new one revokes the old.
- Wrong, expired, used-up and revoked all give the same 403, "This code is not valid or has expired".
- Checking uses, counting the use and adding the member happen in one transaction, so a single-use code can't be used twice at once.
- Limits: 10 tries per minute per address, plus 10 wrong codes per hour per account (429). The preview counts too.
- **Honest limit:** on plain HTTP, someone listening on the same network can read a code as it is typed, just as they can read a password today (ADR-0006). A challenge scheme wouldn't help while the session cookie travels the same way. Short lifetimes, use counts and the approval switch limit the damage; TLS (R-3) is the real fix.

### 5.5 API (contract 2.2.0 in BE-015, then 2.3.0 in BE-016; both additive)

| Route | Who | Notes |
|---|---|---|
| `POST /auth/signup` | public, limited | `{ username, password, clientType }` → `LoginResponse`. 409 before setup is done; 403 when sign-up is off. **No email field:** an unverified email could block a real invitation |
| `GET /auth/setup` | public | adds `signupOpen` |
| `GET /auth/me` | signed in | `access` adds `networks: [{ id, name, role, status }]`. `access.admin` now means "administers at least one network"; `user.role` means hub owner |
| `GET /networks` | signed in | the caller's networks |
| `POST /networks` | signed in | `{ name, hubCode? }`; the hub owner needs no code. Returns the network and its join code, once |
| `PATCH`, `DELETE /networks/:id` | network admin | name, `approveJoins`. Delete needs the name repeated, and 409 while it has devices |
| `POST /networks/join/preview`, `POST /networks/join` | signed in, limited | `{ code }` → name and admin usernames; then → membership |
| `GET /networks/:id/members`; `PATCH`, `DELETE …/members/:userId` | network admin (anyone may remove themselves) | role, approve, remove. The last admin can't leave or be demoted: 409 |
| `GET`, `POST`, `DELETE /networks/:id/join-code` | network admin | details, make new (returned once), revoke |
| `GET /hub/networks`, `POST /hub/networks/:id/admins` | hub owner | list; recover an orphaned network |
| `GET`, `POST /hub/codes`, `DELETE /hub/codes/:id` | hub owner | hub codes |

- `Device`, `Group` and `UserGroup` gain `networkId`. Create requests (`createDevice`, `provisionUdpDevice`, `createGroup`, `createUserGroup`, `approveCandidate`) gain an optional `networkId`; left out, it is the caller's only administered network, or 400 if there are several. `listEvents` gains a `networkId` filter. `createUser` gains an optional `networkId` too: the network the invited person joins.
- Lists return everything the caller may see across their networks, so today's Android app keeps working.
- `RouteDef` gains `manage: 'network'`. The 11 account routes stay `admin: true` (hub owner). The other 23 admin routes become `manage: 'network'`.
- CLI: `pnpm nexus hub:code` prints a hub code (run on the hub computer). `user:create` also adds the user to Home as admin, recreating Home if it was deleted. `user:reset-password` also voids the account's outstanding links, as changing a password already does.
- Settings: `NEXUS_SIGNUP=open|off` (default `open`), `NEXUS_MAX_ACCOUNTS` (default 50).

### 5.6 Enforcement: one place

Network routes and codes go in a new module, `backend/src/modules/tenancy/` (`modules/network` already exists and means Wi-Fi addresses and mDNS). All access rules live in `backend/src/modules/access/index.ts`:

```ts
isHubAdmin(session): boolean;
managedNetworkIds(session): ReadonlySet<string>;           // active admin memberships
visibleGroupIds(session): ReadonlySet<string>;             // never null any more
visibleDeviceIds(session): ReadonlySet<string>;
requireManageDevice(session, id) / requireManageGroup / requireManageUserGroup / requireManageNetwork
```

- **Today `null` means "admin, sees everything". Remove that value**, so the compiler finds every place that relied on it: devices, events, WebSocket hub, `accessOf`.
- `manage: 'network'` routes answer 403 before validation to anyone who administers no network. Then the handler decides on the object: not visible → 404, exactly like an unknown id; visible but not administered → 403.
- **Ids inside request bodies are the main danger.** Groups are exclusive, so adding a device id to your group *moves* it. Without a check, a network admin could take another network's device by knowing its id. `groupIds`, `deviceIds`, `userIds` and `deviceGroupIds` must all belong to the target network; a foreign id gets the same error as an unknown one.
- WebSocket views use the same functions. Joining, leaving, approval and role changes publish `access.updated`, which already makes clients reload.
- `server/info` returns UDP details to network admins. Hub events stay with the hub owner.
- Discovery is hub-wide: every network admin sees candidates, and the first to approve one takes it into their network.

### 5.7 New risks and what stops them

Until now every signed-in person had been invited. **From this wave, "signed in" no longer means "trusted".** Every check below needs a test.

| # | Risk | Protection |
|---|---|---|
| N1 | A stranger on the Wi-Fi signs up | Sees no device, group, event, member or network name. A sweep calls every signed-in route as such a user |
| N2 | Guessing a code | 50 bits, §5.4 limits, one error for every failure |
| N3 | Taking a device across networks through a body id | §5.6 check, plus the database trigger |
| N4 | Learning about other networks | 404 for hidden ids; names unique per network only; preview only with a valid code |
| N5 | Flooding with accounts | 10 sign-ups per hour per address, 50 accounts, unused accounts removed after 7 days (`unused_expires_at`, §5.3) |
| N6 | Discovering usernames through sign-up | Unavoidable with chosen usernames ("taken"). Rate limited, and accepted in the threat model |
| N7 | A removed member keeps watching | Their live view is recomputed at once, and they get `access.changed` |
| N8 | A leaked join code | Expiry, use count, one-tap revoke, approval switch, "joined" shown in the network's activity |
| N9 | Losing data in the upgrade | §5.3 rules 1 and 6, and a test on a copy of a populated 2.1.0 database that counts rows before and after |
| N10 | Exhausting the hub | At most 3 networks per account and 200 devices per network; password changes get the login rate limit |
| N11 | A harmful package update | Exact pins, lockfile, no install scripts (`allowBuilds` stays `esbuild` only), G8 offline scan |

---

## 6. Limits every card keeps

- **CSP unchanged.** No `unsafe-*`, no new sources, no `eval`, no inline `style` in server HTML. The zero-violation check in `harness/e2e/web/qa-ui002.spec.ts` also covers `/login`, `/signup`, `/welcome` and Rooms.
- **Budgets** (`scripts/bundle-budget.mjs`): initial JS ≤ 260 KB and must not contain `gsap`, `lenis`, `vanta` or `three`; the fog chunk ≤ 150 KB; all GSAP chunks together ≤ 65 KB; CSS ≤ 45 KB.
- **Works without decoration.** With every lazy chunk blocked, sign-in, sign-up and Overview still work.
- **Reduced motion, keyboard, screen reader, contrast, Night and Daylight, 375 px and 1440 px:** design §13 checklist.
- **Never** use port 3000 or the repo's `data/`, stop the owner's hub, push, bypass the pre-commit hook, or put real credentials in tests.

---

## 7. Order of work

```
FND-001 ─┬─ BE-015 networks ── BE-016 sign-up + codes ─┬─ WEB-010 sign-up, welcome, networks ─┐
         │                                             └─ AND-009 Android                     ├─ QA-003
         ├─ UI8-02 auth scene + fog ─────────────────────┘ (WEB-010 needs both)               │
         └─ UI8-01 smooth scroll ── UI8-03 Overview GSAP ── UI8-04 Rooms ─────────────────────┘
```

- **One agent:** FND-001, UI8-01, UI8-02, UI8-03, BE-015, BE-016, WEB-010, UI8-04, AND-009, QA-003.
- **Several agents:** the three branches after FND-001 share no source files, but don't run more than three at once: this Mac's timing tests fail under heavier load.
- Merge each card into `integration/wave-7` after `scripts/check-scope.mjs <ID> integration/wave-7` and the merge gate. Rebuild `contracts`, `udp-protocol` and `backend` after switching branches.
- BE-015 is the risky one. It must merge with **no visible change** on an upgraded hub before sign-up is opened in BE-016.
- **Undo:** the UI cards can be reverted alone. Sign-up can be switched off with `NEXUS_SIGNUP=off`. Going back past 0008 means restoring `nexus.db.before-0008`.

---

## 8. Cards

Every card: branch `feature/<ID>`, small commits, tests named with requirement ids, notes in `docs/ledger-notes/<ID>.md`, `verify.sh --level merge` green. The allowed paths are in the ledger. `docs/AGENT_GUIDELINES.md` §2 normally forbids workers to edit contracts, migrations, `core/`, root configs and ADRs; where a Wave 7 card lists such a path, this plan is the approval.

### FND-001 Foundation
1. Create `integration/wave-7`. Add the five packages from §2 with exact versions; commit the lockfile.
2. Write ADR-0016 (§1 D1–D4, §5) and ADR-0017 (§1 D5–D6, §2, §4.1, GSAP licence). Mark the replaced parts of ADR-0008, 0014 and 0015. Add design §22 (from §3 and §4) and update design §7, §7.5, §9.4 and §12.
3. Add the §6 budgets to `bundle-budget.mjs`, and the ESLint bans: `gsap`, `lenis`, `vanta` and `three` only in their owner files.

**Done when** the build is otherwise unchanged and the merge gate is green.

### UI8-01 Smooth scroll and page turning — §3.1–§3.3
**Tests:** each helper with and without Lenis; Back restores the position in the middle of a glide; the page doesn't move behind an open sheet; inner lists scroll; drag auto-scroll works; reduced motion never downloads the chunk; rail direction.

### UI8-02 Auth scene and fog — §4.1–§4.3
Apply it to today's sign-in, setup, join and reset pages. No behaviour change, no sign-up yet.
**Tests:** 24 mounts with no WebGL warning; every "do not start it" condition; form works with the chunks blocked; existing auth specs pass unmodified; no layout shift when the scene arrives; screenshots in both themes and sizes.

### UI8-03 GSAP on Overview — §4.4
**Tests:** greeting has the right accessible name and plays once; Flip keeps focus and selection; CLS ≤ 0.02; Stage to Dock and Arrange specs pass unmodified.

### UI8-04 Rooms — §3.4
**Tests:** swipe, keys and pills; tile tap sends exactly one command and shows pending until confirmed; drag sends only on release; failure returns to the real state; works for a member with one group; phone and desktop.

### BE-015 Networks: data, contract, enforcement — §5.2, §5.3, §5.5, §5.6
All of migration 0008, contract 2.2.0, and every route except sign-up, joining and codes. Until BE-016, only the hub owner can create a network.
**Tests:** the upgrade test (N9) on a populated 2.1.0 file; a two-network access matrix over **every** authenticated route, REST and WebSocket, with the coverage check extended; N3 for each body field, and by direct SQL against the triggers; last-admin rules; `null` gone from the access types; the CLI adds users to Home.
**Stop and report** if any existing access test needs a weaker assertion.

### BE-016 Sign-up and access codes — §5.4, §5.5, §5.7
Contract 2.3.0: sign-up, `hubCode`, hub codes, join codes, preview and join, the two settings and the CLI changes.

**Tests:** two people racing for one single-use code; one identical answer for every bad code; both limits; restart keeps codes valid; codes never in logs, events or later responses (extend `accounts-secrets.test.ts`); sign-up before setup, switched off, at the cap; clean-up never removes the protected accounts; the "no network" sweep (N1).

### WEB-010 Sign-up, welcome and networks — §4.2, §5.1, §5.2
- `/signup` in the auth scene; `/welcome` with the two doors.
- **Code entry:** drawn as 5 + 5 cells but one real `<input>`, so paste, autofill and screen readers work. Each character lights its cell. A valid code turns the cells into the network's name card to confirm.
- Networks page: members, approvals, roles, join code (shown once, copy button), name, delete with the slide-to-confirm. Network switcher. Hub codes on the Users page.
- Split `useIsAdmin()` into `useIsHubAdmin()` (Users page, hub codes) and `useCanManage(networkId)` (everything else that uses it today). Check each use; don't replace blindly.
- A pending member sees "Waiting for priya to approve you", and enters by itself when approved.

**Tests:** both doors end to end; wrong code; approval while the page is open; removal while the page is open; the switcher hides the other network's devices everywhere, including search and Activity.

### AND-009 Android — §5.1, §5.2, §5.5
Sign-up, create, join with preview, switcher, members, approvals, join code (`FLAG_SECURE`), per-network admin checks. Native look; no GSAP equivalent.
**Tests:** Robolectric and MockWebServer; `:core:integrationTest` for sign-up → join → control → removed.

### QA-003 End to end and security review
- Cross-client: A sets up the hub and makes a hub code. B signs up on the web and creates a network. C signs up on Android and joins B's network with a code. C controls B's device. A and B can't see each other's devices by any route or socket frame. B removes C, and C loses access at once.
- `docs/security/WAVE7_THREAT_MODEL.md`: N1–N11, each with its test.
- Full gate, twice in a row.
- Update HANDBOOK, API_GUIDE, `.env.example` and DATABASE_SCHEMA.

---

## 9. Not in this wave

- **Sign up with Google.** ADR-0014 forbids it today, and invited email addresses need careful handling. Linking Google after signing up works.
- **TLS on the local network (R-3).** It matters more once strangers can sign up. Recommended as the next wave.
- Replacing Anime.js with GSAP (Anime.js costs about 18 KB). Decide after this wave.
- Moving a device between networks: remove it and add it again.
