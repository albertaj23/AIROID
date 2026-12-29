# Frontend overhaul (UI-001) — owner plan, 2026-12-24

The owner's plan for restyling every AIROID/Nexus web screen in PlaySync's warm, playful visual language, with Anime.js v4 motion. The current visual direction is further specified in [`FRONTEND_ARCHITECTURE.md`](../FRONTEND_ARCHITECTURE.md): four reference qualities, page composition, an Overview blueprint, section-by-section interactions, component/content rules and a design-review checklist. That guide is the starting point for future agents; this file records the UI-001 migration map and source provenance.

## Goal and boundaries

- Presentation only. No change to API contracts, auth/session behaviour, roles, permissions, device commands, capability limits, group rules, event filtering, realtime sync or offline behaviour. Do not edit backend, Android, contracts, database or API.
- Keep React 19, React Router, Vite, pnpm and plain CSS. **Do not port Tailwind.**
- No external fonts, images, icon CDNs or runtime network dependencies (the offline scan must stay green).
- Every state stays understandable without colour or motion: visible status text, semantic controls, keyboard access, focus indication, `prefers-reduced-motion`.
- Management, event and admin pages stay calm and information-dense. Playful treatment is for hierarchy, surfaces and brief feedback, never for errors or security-sensitive information.
- Keep it a device hub: no music-player copy, playback metaphors, PlaySync story/chapter, music-device avatars, simulator or mascot components.

## Reference: PlaySync (`albertaj23/playsync`, the owner's own repository)

| PlaySync source | Reuse | AIROID destination |
|---|---|---|
| `web/src/index.css` | cream/plum light theme, warm dark theme, coral/mint/amber/sky roles, rounded surfaces, reduced-motion CSS (verify contrast, don't copy blindly) | `web/src/styles.css` |
| `web/src/lib/theme.tsx` | OS theme first, explicit toggle, guarded `localStorage`, root theme class | `web/src/lib/theme.tsx`, provider in `web/src/app/AppProviders.tsx` (don't move `AuthBootstrap`/`RealtimeBridge`), toggle in the shell |
| `web/src/lib/motion.ts` | Anime.js v4 named helpers + reduced-motion guard | `web/src/lib/motion.ts` + unit tests |
| `web/src/lib/useAnime.ts` | ref-scoped scope, cleanup/revert, late-attached refs | `web/src/lib/useAnime.ts` + unit tests |
| `web/src/components/shell/*` (Sidebar, TabBar, TopBar, AppShell, nav) | collapsible desktop sidebar, compact mobile tabs + More, top bar with account/theme/search | replace the nav in `web/src/components/Layout.tsx`; `web/src/components/shell/*` |
| `docs/ui-voice.md` | friendly copy on user-facing screens; calm precise copy for technical content; keep server messages verbatim | loading, empty, validation, recoverable error states |

Watermelon widgets (see decision 1): command search, adaptive slider, feature tour, copy confirm.

## Route and file map (reconcile with the live `AppRoutes.tsx` first; discovery lives inside `AddDevicePage.tsx`, don't create a new page)

| Screen | Files | Pattern | Must stay unchanged |
|---|---|---|---|
| Providers and frame | `main.tsx`, `App.tsx`, `app/AppProviders.tsx`, `app/AppRoutes.tsx`, `components/Layout.tsx`, `styles.css` | shell, theme provider, responsive layout | auth bootstrap, protected routes, realtime bridge, routes, sync banner |
| Shell / navigation | `Layout.tsx`, `ConnectionIndicator.tsx`, `ToastViewport.tsx`, `components/shell/*` | sidebar, tabs, top bar, command palette | admin-only nav, connection state, sign-out, account link, stale/sync notices, toasts |
| Sign-in, register, first-run setup | `LoginPage.tsx`, `RegisterPage.tsx`, `SetupPage.tsx`, `PasswordFields.tsx` | standalone auth frame (no authenticated shell) | redirect-back, invite code, setup code, confirmation, rate limit, server errors |
| Dashboard | `DashboardPage.tsx`, `DeviceCard.tsx` | cards, `enterUp`, totals with `countUp`, first-use tour | grouping modes (URL-based), live values, empty/loading |
| Add device + discovery | `AddDevicePage.tsx`, `GroupPicker.tsx` | two-column profiles / candidates, clear approve/reject | creation, scan, approval/rejection, validation, groups, errors |
| Edit device | `EditDevicePage.tsx`, `MetadataEditor.tsx`, `GroupPicker.tsx`, `ConfirmDialog.tsx` | consistent form, destructive clarity | fields, membership, delete confirmation, errors |
| Device detail + controls | `DeviceDetailPage.tsx`, `CapabilityControl.tsx`, `DeviceCard.tsx`, `StatusDot.tsx`, `CommandHistory.tsx`, `ConfirmDialog.tsx` | slider for numeric controls; `pop` on confirmed success; restrained `shake` on actionable rejection | every control type, bounds/step, pending/result/error, online/offline, history, removal, simulator connectivity |
| Groups | `GroupsPage.tsx`, `GroupPicker.tsx`, `ConfirmDialog.tsx` | friendly cards, member checklist | create/rename/describe/delete, membership |
| Events | `EventsPage.tsx`, `.events/.event/.filters/.badge` | calm timeline, quiet filters | cursor paging, filters, refresh, timestamps, links |
| Connect a phone | `ConnectPage.tsx`, `QrCode.tsx` | QR card + copy-address confirmation | LAN-off/no-address/error states, exact URL, quiet zone stays white in both themes, no secrets in QR |
| Account | `AccountPage.tsx`, `PasswordFields.tsx` | calm security layout | sessions, password, sign-out, messages |
| Admin users / invites | `AdminUsersPage.tsx`, `AdminInvitesPage.tsx`, `ConfirmDialog.tsx` | denser lists, explicit admin section | admin-only links, server authorization, invite lifecycle, confirmations |
| Forbidden / not found | `Forbidden.tsx`, `NotFoundPage.tsx` | clear explanation, safe way back | 403 / unknown-route outcomes |

## Anime.js v4

v4 API only (`animate`, `stagger`, `createScope`, …), never v3 `anime({ targets })`. One animation owner per element. Never put initial `opacity: 0` in JSX/CSS (paused or failed JS must not hide content). Entrances under 900 ms; loops stop when hidden/unmounted; reduced motion makes every helper a no-op or final-state update.

| Helper | Use | Target |
|---|---|---|
| `reduced()` + `enterUp()`/`stagger()` | reveal dashboard sections and cards after data loads | `DashboardPage.tsx`, `DeviceCard.tsx` |
| `pop()` | when a command reaches `succeeded` (API/realtime state, never before) | `CapabilityControl.tsx` |
| `shake()` | one short cue on a visible validation/error message, never the only signal, never every render | form error containers |
| `countUp()` | device/online totals; final text equals the real count | `DashboardPage.tsx` |
| `breathe()` | only while connecting/reconnecting; stops on state change, unmount, hidden tab | `ConnectionIndicator.tsx` |
| `celebrate()` | at most once after first-run admin setup if the page stays mounted; otherwise omit; never on routine toggles | `SetupPage.tsx` |
| `useAnime()` | scope + revert on cleanup, refs attached after loading | `web/src/lib/useAnime.ts` |

Don't port `heroText`, `morphDots`, `unfold`.

## Phases

0. Baseline: read the files above and their tests; record accessible names and desktop/375 px screenshots; run web typecheck, tests, build, browser and offline checks and save the results.
1. Tokens and theme: semantic light/dark variables (background, raised surface, text, muted, border, focus, primary, success, warning, danger, unknown) with verified contrast; theme provider + visible toggle; restyle buttons, fields, cards/panels, badges, status dots, alerts, dialogs, toasts, device cards, forms, QR through the existing class names.
2. Anime.js runtime: add `animejs` ^4.5 to `@nexus/web` via pnpm; record the bundle delta; helpers + unit tests (reduced motion, late-ref attach/cleanup, exact count-up final values); apply the map above.
3. Shell and widgets: sidebar / mobile tabs + More / top bar with all links (Devices, Add device, Groups, Events, Connect a phone, Account, and Users/Invites for admins only); command palette (keyboard open/close, focus management, arrow navigation, no placeholder actions); slider, tour, copy confirm (decision 1); auth screens use the palette without the shell.
4. Apply the route map in user-flow order: dashboard → device detail → add/edit/discovery and groups → events and connect → account, auth, setup, admin → forbidden/not-found and connection states.
5. QA: typecheck, web tests, build, harness browser suite (never weaken assertions); every route at desktop and 375 px, light/dark, reduced motion, keyboard only, disconnected hub, stale sync, empty data, rejected and pending commands, member/admin, LAN off/no address; no horizontal overflow; visible focus; contrast; focus return after dialogs/palette; offline scan green; bundle delta recorded.

## Coordinator decisions (2026-12-24)

1. **Watermelon licence not verified → no Watermelon source is copied.** PlaySync's own `web/src/components/watermelon/README.md` records that neither the Watermelon site nor its registry publishes licence text. As the owner's plan requires, AIROID gets its **own** implementations of the four interactions — command search, adaptive slider (native range input underneath), feature tour, copy confirm — written from scratch for AIROID with plain CSS and Anime.js, with no `motion` or `lucide-react` dependency. They live in `web/src/components/widgets/` (not `watermelon/`), and `web/src/components/widgets/README.md` records that decision and that no Watermelon code was used.
2. **PlaySync is the owner's repository** (`albertaj23`), so its theme, motion helpers, shell layout and CSS tokens may be adapted directly; record the source file for each adaptation in the widgets README.
3. **Icons:** inline SVG components written in AIROID (no icon package).
