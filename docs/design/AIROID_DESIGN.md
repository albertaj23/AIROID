# AIROID design system — "Lumen Field" (UI-002)

**Status:** Accepted design direction (owner request, 2026-12-25). Governs every web screen.
**Supersedes:** the visual and dependency parts of ADR-0009 and `docs/FRONTEND_ARCHITECTURE.md` (see ADR-0010). The data-honesty, contract, realtime, auth and offline rules in those documents still apply unchanged.
**Written for:** implementation agents (Sonnet). Every decision below is already made. If something is not specified, pick the option closest to the examples here and write it down in your ledger note; do not invent a new visual idea.

---

## 0. How to use this document (read first)

1. Read §1 (concept) and §2 (non-negotiables) once, fully.
2. Find your card in §14. It lists the sections you need, the files you own, the steps and the acceptance checks.
3. Copy values from the token tables exactly. Never type a raw colour, font size, duration or easing in a component: use the CSS variable or the `motion` preset named here.
4. When a section gives a code skeleton, start from it. Keep the names.
5. Before you say "done", run the checks in §13 for every state your card touches.

Vocabulary used throughout:

| Term | Meaning |
|---|---|
| **Field** | The animated background layer behind every screen (§5). |
| **Iris** | The AIROID logo mark (§6). |
| **Object** | An illustrated, animated SVG picture of one device that reflects its real state (§8). Replaces "icon + name" tiles. |
| **Stage** | The large area at the top of Overview where device Objects stand together (§9). |
| **Dock** | The compact strip the Stage collapses into when you scroll down (§9). |
| **Focus sheet** | The maximised overlay for one device, opened from the Stage, Dock or a card (§9). |
| **Pulse** | The light that travels from the hub to an Object when a command is sent (§7.4). |
| **Data motion** | Motion caused by a real event (state change, command result, sync change). |
| **Ambient motion** | Decorative motion with no data meaning (Field drift, Iris idle). |

---

## 1. Concept: "Lumen Field"

AIROID is a lantern in a dark field. The hub is the light at the centre (the Iris). Every device is a luminous **object** standing in that light: a lamp glows as bright as it really is, a speaker ripples as loud as it really plays, a thermostat dial shows its real target. Around them, a slow field of motes drifts, like dust in a beam: that is the local network, always alive, so **the background is never empty**.

Three moods, used deliberately:

| Mood | When | Look |
|---|---|---|
| **Calm** (default, 95% of the time) | Browsing, reading, managing | Slow Field drift, quiet Iris, steady Objects, no movement in the content area |
| **Signal** | A real change happens | A ripple in the Field at that device, a Pulse, a bloom on confirm, a count changes |
| **Alert** | Error, rejection, disconnect | Colour + text first; one short shake at most; the Field dims and slows, never flashes |

Design references (qualities, not things to copy): a darkroom safelight (warm light on deep ink), an observatory instrument panel (precise mono readouts), museum object labels (an object with a small, exact caption), and generative "particle" art (living, but quiet).

---

## 2. Non-negotiables

These come from the SRS, ADR-0003/0004/0006/0007/0008 and ADR-0010. A screen that breaks one is not done.

1. **Offline.** No runtime request to any host but the hub. Fonts are bundled from `@fontsource-variable/*`. No CDN, no remote images. The offline scan (G8) must stay green.
2. **CSP.** The hub sends `default-src 'self'; script-src 'self'; style-src 'self'`. So: no `<style>` tags or `style="..."` strings in HTML; no `eval`/`new Function`; no inline `<script>`. Setting styles from JavaScript through the CSSOM (`el.style.x = …`, React `style={{}}`, Motion, Anime.js) is allowed. Canvas is allowed. Images may be `data:` URLs.
3. **Data honesty.** Data motion only follows real events. Never show success before the server confirms it. Charts plot only real records (§10.1). Ambient motion must never look like data (no fake meters, no random "activity").
4. **Content is visible without JavaScript animation.** Never put `opacity: 0` (or an off-screen transform) in CSS or JSX as an initial state waiting for an animation. Animate *from* a hidden state *to* the visible one in JS, so that if JS or motion fails, content is already shown.
5. **Reduced motion.** With `prefers-reduced-motion: reduce` (or the in-app "Reduce motion" toggle, §11.4): no ambient motion, no scroll-linked scaling, no Pulse travel; state changes are shown instantly. The Field is drawn once, still, so the background is still not empty.
6. **Text first.** Every state has a visible text label. Colour, glow and motion are extra cues only.
7. **Keyboard and screen reader.** Every control reachable by Tab, visible focus ring, dialogs trap focus and return it, every Object has `role="img"` and an `aria-label` describing its real state.
8. **Performance.** One `<canvas>` for the Field. Everything that animates pauses when the tab is hidden or the element is off-screen. Initial JS ≤ 260 KB gzip; charts load in their own chunk (§12).
9. **Plain CSS.** No Tailwind, no CSS-in-JS runtime, no component framework (shadcn, Radix, MUI…). Components are ours.
10. **Brand.** The product is **AIROID**. The page title is `AIROID`. "Nexus" stays only in technical docs and API names.

---

## 3. Colour

Two themes from one token set. **Night** is the default and the expressive one; **Daylight** is the same design on warm paper. The theme follows the OS until the user picks one (existing guarded `ThemeProvider`).

Palette idea: deep blue-black **Ink**, a warm **Ember** for everything the user can *do*, and a cool **Phosphor** for everything that is *alive and confirmed*. No purple, no blue-to-purple gradients.

### 3.1 Tokens — Night (default, `:root` and `:root.dark`)

| Token | Value | Use |
|---|---|---|
| `--ink-0` | `#07090D` | Page base, below the Field |
| `--ink-1` | `#0D1117` | Main surfaces |
| `--ink-2` | `#141A22` | Raised surfaces: cards, rail |
| `--ink-3` | `#1C2430` | Hover, selected rows, inputs |
| `--line` | `rgb(160 180 210 / 12%)` | Hairlines, card borders |
| `--line-strong` | `rgb(160 180 210 / 24%)` | Input borders, dividers that matter |
| `--text` | `#E9EDF2` | Body text |
| `--text-muted` | `#93A0AF` | Secondary text, captions |
| `--text-faint` | `#64707F` | Placeholders, disabled (never for information) |
| `--ember` | `#FF7444` | Primary action, selected nav, slider fill |
| `--ember-hover` | `#FF8F66` | Hover |
| `--ember-ink` | `#1A0A04` | Text on ember |
| `--ember-glow` | `rgb(255 116 68 / 32%)` | Glow behind primary actions and active Objects |
| `--phosphor` | `#3DDCB4` | Live, online, confirmed, success |
| `--phosphor-glow` | `rgb(61 220 180 / 28%)` | Glow for live states |
| `--saffron` | `#F4C24F` | Warning, pending, reconnecting |
| `--rose` | `#FF5C77` | Error, danger, failed, destructive |
| `--sky` | `#8DB8FF` | Information, links in text, **focus ring** |
| `--fog` | `#818D9B` | Unknown / offline-unknown status |
| `--glass` | `rgb(13 17 23 / 62%)` | Rail, Dock, top capsule (with `backdrop-filter: blur(18px) saturate(140%)`) |
| `--shadow-1` | `0 1px 0 rgb(255 255 255 / 4%) inset, 0 8px 24px -12px rgb(0 0 0 / 60%)` | Cards |
| `--shadow-2` | `0 24px 64px -24px rgb(0 0 0 / 75%)` | Dialogs, Focus sheet, menus |

### 3.2 Tokens — Daylight (`:root.light`, and `@media (prefers-color-scheme: light)` before a choice)

| Token | Value |
|---|---|
| `--ink-0` | `#EFEBE3` (warm stone) |
| `--ink-1` | `#F7F4EE` |
| `--ink-2` | `#FFFFFF` |
| `--ink-3` | `#ECE7DD` |
| `--line` | `rgb(40 32 20 / 12%)` |
| `--line-strong` | `rgb(40 32 20 / 24%)` |
| `--text` | `#15181D` |
| `--text-muted` | `#5A6270` |
| `--text-faint` | `#8A919C` |
| `--ember` | `#B63C16` |
| `--ember-hover` | `#9A3212` |
| `--ember-ink` | `#FFFFFF` |
| `--ember-glow` | `rgb(182 60 22 / 22%)` |
| `--phosphor` | `#0A745B` |
| `--phosphor-glow` | `rgb(10 116 91 / 20%)` |
| `--saffron` | `#8B5E00` |
| `--rose` | `#C4233F` |
| `--sky` | `#1F55C7` |
| `--fog` | `#5F6772` |
| `--glass` | `rgb(255 255 255 / 66%)` |
| `--shadow-1` | `0 1px 2px rgb(40 32 20 / 6%), 0 10px 24px -14px rgb(40 32 20 / 25%)` |
| `--shadow-2` | `0 28px 64px -28px rgb(40 32 20 / 40%)` |

### 3.3 Semantic aliases (components use these, not the raw names)

```css
--bg: var(--ink-0);            --surface: var(--ink-1);       --surface-raised: var(--ink-2);
--surface-hover: var(--ink-3); --border: var(--line);         --border-strong: var(--line-strong);
--action: var(--ember);        --action-hover: var(--ember-hover); --action-text: var(--ember-ink);
--ok: var(--phosphor);         --warn: var(--saffron);        --danger: var(--rose);
--info: var(--sky);            --unknown: var(--fog);         --focus: var(--sky);
```

**Old-token compatibility:** UI2-01 maps every old variable in `web/src/styles.css` (`--primary`, `--surface-2`, `--muted`, `--accent`, `--header-bg`…) to these aliases, so untouched screens adopt the palette at once.

### 3.4 Status colour vocabulary (one meaning each, everywhere)

| State | Colour | Label text | Object treatment |
|---|---|---|---|
| online | `--ok` | "Online" | Steady, full colour |
| offline | `--unknown` | "Offline" | Desaturated (`filter: saturate(0.15)`), 60% opacity, no glow |
| unknown | `--unknown` | "Unknown" | Like offline plus a dashed outline |
| pending (command sent) | `--warn` | "Sending…" / "Waiting for device" | Ghost outline of the desired state over the real state |
| succeeded | `--ok` | "Done" | One bloom (§7.3) |
| rejected / failed / timed out | `--danger` | The server's message | One shake, red outline 2 s |
| stale (sync lost > 10 s) | `--warn` | "Stale — last synced HH:MM:SS" | Whole content area at 70% saturation |

Never use green for unknown or stale. Never use ember for status (ember means "you can act").

### 3.5 Contrast

All text tokens on `--bg`, `--surface`, `--surface-raised` and `--surface-hover` must be ≥ 4.5:1 (body) and ≥ 3:1 (≥ 24 px text, focus rings, status marks), in both themes. The values above were checked by the designer (2026-12-25): the lowest pair is 4.61:1 (Daylight saffron on `--ink-3`), action text on ember is 7.2:1 (Night) and 5.8:1 (Daylight). The existing automated test `web/tests/unit/contrast.test.ts` is extended to every token pair above; it must pass. `--text-faint` is exempt only because it is never used for information.

---

## 4. Typography

Three variable fonts, bundled locally (OFL-1.1). Import once in `web/src/main.tsx`:

```ts
import '@fontsource-variable/unbounded';        // display
import '@fontsource-variable/instrument-sans';  // body
import '@fontsource-variable/jetbrains-mono';   // data
```

| Token | Value |
|---|---|
| `--font-display` | `'Unbounded Variable', 'Unbounded', ui-sans-serif, system-ui, sans-serif` |
| `--font-body` | `'Instrument Sans Variable', 'Instrument Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif` |
| `--font-mono` | `'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace` |

**Personality rule:** extreme contrast, used sparingly. Display text is *wide and heavy* (Unbounded 700–800, tight tracking). Body text is *calm and light* (Instrument Sans 400). Numbers that matter are *big and heavy, with a thin unit* (e.g. **62**<span>°C</span> where "°C" is weight 250 at 45% size). Mono is only for IDs, URLs, versions, timestamps and exact values.

### 4.1 Type scale (fluid; root 16 px)

| Token | Size | Font / weight / tracking / line-height | Use |
|---|---|---|---|
| `--t-hero` | `clamp(2.6rem, 1.6rem + 4vw, 4.5rem)` | display 800 / -0.04em / 1.0 | Auth hero, Stage title |
| `--t-h1` | `clamp(1.9rem, 1.4rem + 2vw, 2.75rem)` | display 750 / -0.03em / 1.05 | Page titles |
| `--t-h2` | `1.375rem` | display 650 / -0.02em / 1.15 | Section titles |
| `--t-h3` | `1.0625rem` | body 600 / -0.005em / 1.3 | Card titles, device names |
| `--t-body` | `0.9375rem` | body 400 / 0 / 1.55 | Paragraphs, rows |
| `--t-small` | `0.8125rem` | body 450 / 0.005em / 1.45 | Captions, meta |
| `--t-label` | `0.75rem` | body 600 / 0.06em / 1.2, `text-transform: uppercase` | Field labels and eyebrow labels only |
| `--t-metric` | `clamp(2rem, 1.5rem + 1.6vw, 3rem)` | display 800 / -0.03em / 1.0, `font-variant-numeric: tabular-nums` | Big numbers (counts, values) |
| `--t-unit` | `0.45em` of the metric | body 250 | Units after metrics |
| `--t-mono` | `0.8125rem` | mono 450 / 0 / 1.45, tabular | IDs, URLs, timestamps |

Rules:
- Sentence case everywhere except `--t-label`. No title case, no ALL-CAPS headings.
- At most **one** `--t-hero` per screen and one `--t-h1`.
- All numbers that update live use `font-variant-numeric: tabular-nums` so they don't jitter.
- Line length for paragraphs: max `68ch`.
- `text-wrap: balance` on headings, `text-wrap: pretty` on paragraphs.
- Minimum text size 12 px (0.75rem), and only for labels.

---

## 5. The Field (background — never empty)

Every screen, authenticated or not, sits on the same four-layer background. It lives in one component, `web/src/components/ambient/AmbientField.tsx`, mounted once in `App.tsx` *outside* the routes, so it never re-mounts on navigation.

| Layer (bottom → top) | What | How |
|---|---|---|
| 1. Base | Solid `--bg` | CSS on `body` |
| 2. Aurora | Two very soft light pools: ember at top-left (8% opacity Night / 6% Daylight), phosphor at bottom-right (6% / 4%) | Two absolutely positioned `div`s with `radial-gradient`; they drift ±4% over 60 s (CSS `@keyframes`, disabled under reduced motion) |
| 3. Motes | 40–140 particles linked by faint lines when close | One `<canvas>`, `position: fixed; inset: 0; pointer-events: none; z-index: 0` |
| 4. Grain | Film grain, 3.5% opacity Night / 2.5% Daylight | `::after` with an SVG `feTurbulence` `data:` URL, `mix-blend-mode: overlay` |

All page content sits above at `z-index: 1`. Surfaces are semi-opaque (`--surface` at 86–94%), so the Field shows faintly at the edges and through glass, never behind body text.

### 5.1 Motes spec

| Property | Value |
|---|---|
| Count | `clamp(40, viewportArea / 14000, 140)`; halve when `navigator.hardwareConcurrency <= 4` |
| Size | 0.6–1.8 px radius, random per mote, fixed |
| Colour | 85% `--text-muted` at 35% alpha; 10% `--phosphor` at 50%; 5% `--ember` at 50% |
| Drift | 4–14 px/s, slow noise-based direction change (no jitter) |
| Links | Line between two motes closer than 110 px; alpha = `(1 - d/110) * 0.16` |
| Pointer | Motes within 140 px of the pointer drift away gently (max 30 px/s). Touch: no pointer effect |
| Frame rate | rAF; skip the frame if less than 30 ms passed (≈ 30 fps is plenty); devicePixelRatio capped at 2 |
| Pause | `document.hidden` → stop the loop; resume on `visibilitychange` |
| Theme | Read colours from CSS variables on theme change (MutationObserver on `<html class>`) |
| Reduced motion | Draw one still frame (motes + links), no loop, no pointer effect |

### 5.2 Field events (data motion, rate-limited)

The Field listens to the device store and the sync store and turns **real** events into visual signals:

| Real event | Field reaction |
|---|---|
| `device:updated` for a device whose Object is on screen | A **ripple** (expanding ring, 0 → 160 px, 900 ms, colour by status) centred on that Object's on-screen position; motes within the ring are pushed outward slightly |
| Same, Object not on screen | Smaller ripple at the Iris position |
| Sync goes Live after reconnect, or Resynced notice | One wide, soft phosphor wave from the Iris across the screen (1.4 s) |
| Sync Reconnecting/Offline | Motes slow to 30% speed and their links fade to 40%; returns over 1 s when Live |
| Command failed / rejected | Nothing in the Field (errors are shown in content, never as background flashing) |

Limits: at most 1 ripple per device per second, at most 4 ripples on screen at once, and no more than 3 flashes per second anywhere (WCAG 2.3.1). Implement as a tiny pub/sub: `web/src/components/ambient/fieldBus.ts` with `emitRipple({ x, y, tone })` and `emitWave(tone)`; Objects call `getBoundingClientRect()` to send their centre.

### 5.3 Skeleton

```ts
// web/src/components/ambient/motes.ts — pure, unit-testable (no DOM in here)
export interface Mote { x: number; y: number; vx: number; vy: number; r: number; tone: 0 | 1 | 2 }
export function createMotes(w: number, h: number, count: number, rand: () => number): Mote[];
export function stepMotes(m: Mote[], dtMs: number, w: number, h: number,
                          pointer: { x: number; y: number } | null, speed: number): void; // speed 0..1
export function linkAlpha(d: number): number; // (1 - d/110) * 0.16, 0 beyond 110
```

`AmbientField.tsx` owns the canvas, the loop, resize (ResizeObserver), visibility, theme colours and the `fieldBus` subscription. Pass `Math.random` only at the edge, so tests can pass a seeded `rand`.

---

## 6. The Iris (logo)

### 6.1 Form

An eye made of light, which is also a map of the network. Drawn in SVG (`web/src/components/brand/Iris.tsx`), `viewBox="0 0 64 64"`:

```
        ╭─────── outer orbit ring (r=28, stroke 1.5, --line-strong, dashed 2 6) ─────╮
        │   ●  satellites: one dot per ONLINE device, on the outer ring, coloured     │
        │      by device category, evenly spaced, slowly orbiting                     │
        │     ╭── iris ring (r=19, stroke 3, conic gradient ember → phosphor) ──╮     │
        │     │    ╭─ pupil (r=7, --text) with a small catch-light (r=2, white) ─╮   │
        │     │    │  moves up to 4 px toward the pointer                        │   │
        │     ╰────┴─ lids: two arcs (top/bottom) that close for a blink ──────╯     │
        ╰─────────────────────────────────────────────────────────────────────────────╯
```

The satellites are **real data**: the count equals the online-device count from the store (max 12 dots, then the 12th dot shows "+n" in the tooltip). The orbit is ambient.

Wordmark: `AIROID` in `--font-display`, weight 800, tracking `0.04em`, uppercase (the only uppercase display text in the product), with the two **I**s drawn as thin vertical lines (weight 200), echoing the pupil. Built as live text plus CSS (no image), so it stays sharp and accessible.

### 6.2 Sizes and placement

| Size | Where | Shows |
|---|---|---|
| `xl` 160 px | Auth screens (sign-in, setup, register), 404 | Mark + wordmark below, satellites hidden (no data yet) |
| `lg` 96 px | Overview Stage, top-left | Mark + wordmark right |
| `md` 40 px | Rail header (expanded), top capsule on mobile | Mark + wordmark |
| `sm` 28 px | Rail collapsed, Dock | Mark only |

**Resize behaviour (the "responsive logo"):** the Iris is one shared element (`<motion.div layoutId="iris">`). When Overview scrolls past the Stage, the `lg` Iris flies and shrinks into the Rail/Dock slot (`sm`) along a smooth curve (spring, §7.2 `spring.soft`). Scrolling back up returns it. On route change from an auth screen to the app, the `xl` Iris flies into the Rail. Under reduced motion it simply appears in the new place.

### 6.3 Behaviour states (data-driven)

| App state (from `SyncStatusStore` / store) | Iris |
|---|---|
| Live | Iris ring rotates 360° in 40 s; satellites orbit in 90 s; soft phosphor glow (`drop-shadow(0 0 8px var(--phosphor-glow))`) |
| Reconnecting | Ring turns `--saffron`, rotation stops, the ring "breathes" (scale 0.94 ↔ 1.0, 1.6 s) |
| Offline / signed out | Desaturated, still, lids half-closed |
| Resynced notice | One blink (lids close 120 ms, open 180 ms) + a phosphor ring wave |
| Command succeeded (anywhere) | Pupil dilates (7 → 9 → 7 px, 400 ms) |
| Command failed | Pupil contracts (7 → 5 → 7 px) and the ring flashes `--rose` once (no repeat) |

### 6.4 Interaction (the "responds to the user" part)

| User action | Iris response |
|---|---|
| Pointer moves anywhere | Pupil follows the pointer direction, max 4 px offset, eased (Motion `useSpring`, stiffness 120, damping 18). Touch devices: no follow |
| Idle 8 s with the pointer still | Gaze drifts back to centre; a blink every 6–12 s (random interval) |
| Hover over the Iris | Ring speeds up to 360°/4 s; satellites spread out a little; tooltip: "AIROID · 5 devices online" |
| Click the Iris | Opens the command palette (⌘K). Keyboard: it is a `button` labelled "AIROID — open command palette (⌘K)" |
| **Typing in a password field** (auth screens, change password, reset password) | **Lids close** while the field is focused and has input, and reopen on blur. A privacy wink that tells the user "I'm not looking" |
| Typing in the username field | Pupil follows the caret: horizontal offset = caret position / field width |
| First-run setup succeeds | One celebratory sequence: three fast blinks, the ring spins once, phosphor wave (≤ 1.2 s, once) |

Everything here is ambient or real-event-driven, decorative, and `aria-hidden` except the button label. Reduced motion: still Iris, colour still reflects state, lids still close for password fields (an instant change, not an animation).

### 6.5 Favicon and app icon

Static SVG of the Iris (`web/public/favicon.svg`, plus `apple-touch-icon.png` 180 px exported from it): ember→phosphor ring, ink pupil, on `#07090D` rounded square. No satellites.

---

## 7. Motion system

**One owner per element.** Motion, Anime.js and CSS own what is listed here; GSAP, Lenis and Vanta (ADR-0017) own only what is listed in §22.1:

| Library | Owns | Never use it for |
|---|---|---|
| **Motion** (`motion/react`, v15) | React components entering/leaving (`AnimatePresence`), layout and shared-element transitions (`layout`, `layoutId`), scroll-linked values (`useScroll`, `useTransform`), springs for pointer following, gestures (drag on the Dock, hover/tap) | SVG path drawing, long sequences inside one SVG |
| **Anime.js v4** (existing `lib/motion.ts`, `useAnime`) | SVG internals: Object state animations, Iris lids, ring/needle/arc drawing (`createDrawable`, `svg.morphTo`), the existing `countUp`, `pop`, `shake`, timelines with several steps | Anything Motion is already animating; layout |
| **CSS** | Hover/focus colour changes, Aurora drift, simple opacity/colour transitions under 200 ms, the Rooms scroll-snap strip | Anything that must react to data or be cancelled |
| **GSAP** | The auth scene and onboarding, and the Overview pieces in §22.4 | Anything Motion or Anime.js owns |
| **Lenis** | Page scroll position (§7.5) | Inner scrollers, touch or keyboard scrolling |
| **Vanta** | The background canvas on signed-out and onboarding screens (§22.3) | Any screen showing device data |

Never put two of these on the same element. Where GSAP takes something over, delete the old animation in the same commit.

### 7.1 Durations and easings (tokens; mirror them in `web/src/lib/motionTokens.ts`)

| Token | Value | Use |
|---|---|---|
| `--d-instant` | 80 ms | Press feedback |
| `--d-quick` | 160 ms | Hover, colour, small toggles |
| `--d-base` | 280 ms | Panels, menus, list items |
| `--d-slow` | 520 ms | Page transitions, Focus sheet |
| `--d-scene` | 900 ms | Ripples, once-only celebrations (hard maximum for any entrance) |
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Entrances |
| `--ease-in-out` | `cubic-bezier(0.65, 0, 0.35, 1)` | Moves between two places |
| `--ease-in` | `cubic-bezier(0.5, 0, 0.75, 0)` | Exits (keep exits shorter than entrances) |

### 7.2 Motion presets (`web/src/lib/motionTokens.ts`)

```ts
export const spring = {
  snappy: { type: 'spring', stiffness: 420, damping: 32 },   // toggles, chips
  soft:   { type: 'spring', stiffness: 170, damping: 26 },   // layout moves, Iris docking
  gentle: { type: 'spring', stiffness: 90,  damping: 20 },   // big sheets
} as const;
export const fadeUp = { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 }, transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } };
```

Rule 4 of §2 still holds with Motion. A `motion.div` with `initial={{ opacity: 0 }}` paints invisible first and only becomes visible if the animation runs, so:
- content that is already there when a screen renders (lists, page content) uses `initial={false}`, so it paints in its final state;
- `fadeUp` is only for things that appear *because of a user action or a real event* (a new toast, a newly created device, an opened sheet);
- page transitions never hide the incoming page: the outgoing page fades out, the incoming page enters at **full opacity** and only slides (24 px from the direction moved in the rail, §22.2), so a stalled animation still leaves it readable.

Wrap the app in `<MotionConfig reducedMotion="user" transition={spring.soft}>` and also honour the in-app toggle (§11.4) by passing `reducedMotion="always"` when it is on.

### 7.3 The interaction catalogue (what moves, when)

| Trigger (must be real) | Element | Animation | Owner | Reduced motion |
|---|---|---|---|---|
| Route change | Page content | Out: opacity→0, y −6 (160 ms). In: full opacity, 24 px slide from the direction moved in the rail (a later item from below, an earlier one from above; 280 ms, `--ease-out`); never starts hidden | Motion `AnimatePresence mode="wait"` | Instant swap |
| Data loaded first time on a page | Cards/rows | Stagger fade-up, 40 ms apart, max 8 items animated, rest instant | Motion (`initial` only on items marked `data-new`) | None |
| New item arrives (device created, event arrives) | That item | Fade-up + 1 s `--surface-hover` highlight that fades | Motion | Highlight only |
| Toggle a boolean | Switch thumb | `spring.snappy` | Motion | Instant |
| Command sent | Pulse (§7.4) | Travels hub → Object, 450–700 ms | Anime timeline on an overlay SVG | No travel; Object shows "Sending…" |
| Command succeeded (realtime/API) | Object | **Bloom**: glow 0 → 1 → steady, scale 1 → 1.04 → 1 (420 ms) + Iris pupil dilate + count/values tick with `countUp` | Anime | Value changes instantly; glow appears without scale |
| Command rejected/failed | Object + message | One shake (±6 px, 3 cycles, 360 ms) + red outline 2 s; message appears with fade | Anime (`shake`) | Outline + message only |
| Device goes offline | Object | Desaturate over 600 ms, glow fades | Anime | Instant |
| Sync Reconnecting | Status capsule | Saffron dot breathing (existing `breathe`) | Anime | Static saffron dot |
| Hover a card (pointer only) | Card | Lift 2 px, border to `--border-strong`, soft light follows the pointer inside the card (CSS radial-gradient at `--mx/--my`, set from JS) | CSS + 1 pointermove handler | No lift, no light |
| Press any button | Button | Scale 0.97 for `--d-instant` | CSS `:active` | Same (not motion-sickness relevant) |
| Open dialog / sheet | Panel | Scale 0.96→1 + fade (dialog); slide up + fade (sheet), `spring.gentle` | Motion | Fade only (120 ms) |

### 7.4 The Pulse (signature interaction)

When the user sends a command from anywhere:
1. An overlay SVG (`web/src/components/ambient/PulseLayer.tsx`, fixed, `pointer-events: none`, above content) draws a curved path from the Iris position to the target Object's position (quadratic curve, control point 30% above the midpoint).
2. A 6 px dot (ember, with `--ember-glow`) travels the path in `450 + distance/4` ms (max 700 ms), leaving a fading 40 px trail (`createDrawable` on a copy of the path).
3. On arrival the Object shows its pending ghost (§8.2). The Pulse does **not** mean success.
4. When the command result comes back:
   - succeeded → the Object blooms (§7.3).
   - failed/rejected/timed out → a small rose dot returns along the path to the Iris (300 ms) and the Object shakes.
5. If the Object isn't on screen, the Pulse goes to the Dock chip of that device, or is skipped.

API: `pulseBus.send({ from: DOMRect, to: DOMRect, commandId })` and `pulseBus.resolve(commandId, 'ok' | 'fail')`. `useCapabilityCommand` calls these; it already knows when a command is sent and when it settles.

### 7.5 Scroll

- Wheel and trackpad scrolling on the page glides (Lenis, §22.2). Touch and keyboard scrolling stay native. Under reduced motion Lenis is not created.
- Every programmatic scroll goes through `web/src/lib/scroll.ts` (§22.2). Without Lenis, anchor scrolling is CSS `scroll-behavior: smooth` (off under reduced motion); with it, `html.lenis { scroll-behavior: auto }`.
- Scroll-linked animation only through Motion `useScroll({ target })` + `useTransform` (passive, rAF-based). Never `addEventListener('scroll')` with layout reads.
- Page scroll position is restored on back/forward (React Router `ScrollRestoration`), immediately, never as a glide.
- `ScrollTrigger` (§22.4) is the one other scroll-linked tool: it only starts entrances. It never pins.

---

## 8. Device Objects

### 8.1 Principle

A device is shown as **the thing itself**, illustrated in a consistent style, reflecting its **real reported state**. A lamp that is off looks off. A plug drawing 1,200 W shows current flowing fast. Names are captions under the object, museum-style, not the headline.

Style: flat-dimensional line illustration. 1.5 px strokes in `--text-muted`, surfaces filled with `--surface-raised`, light and glow in ember/phosphor, drawn in a `viewBox="0 0 120 120"`. One file per type in `web/src/components/objects/`. Every Object takes the same props:

```ts
export interface ObjectProps {
  device: UiDevice;          // reported state, status, capabilities (from the store)
  pendingDesired?: StateMap; // desired values not yet confirmed (from device.state.desired)
  size?: 'dock' | 'card' | 'stage' | 'focus';   // 40 / 96 / 160 / 280 px
  interactive?: boolean;     // true only in the Focus sheet (direct manipulation)
}
```

`web/src/components/objects/DeviceObject.tsx` picks the file by `device.type` and falls back to `GenericObject` for unknown or new types (forward compatibility, ADR-0007).

### 8.2 Shared behaviour (all Objects)

| Rule | Detail |
|---|---|
| State source | Only `device.state.reported` and `device.status`. Never read a control's local value |
| Pending ghost | While `pendingDesired` has a key, draw the desired look as a 40%-opacity dashed **ghost** over the real one, with a small saffron "Sending…" caption |
| Offline / unknown | §3.4 treatment; all loops stop |
| Read-only capabilities | Shown as readouts on the Object (mono caption), never as controls |
| Unsupported capability types | Ignored by the Object; still listed in the details panel |
| Accessibility | `<svg role="img" aria-label={describe(device)}>`. `describe()` lives in `objects/describe.ts`: "Hall light, online, on, brightness 60 percent". Decorative glows are `aria-hidden` |
| Loops | Any looping animation (speaker ripples, plug current, sensor shimmer) runs only when the Object is visible (`IntersectionObserver`), the tab is visible, and reduced motion is off |
| Value changes | Animate from the old to the new value in 420 ms (`--ease-out`) via Anime on the SVG attribute. Do not animate on first render |

### 8.3 The catalogue

| Type (`device.type`) | Drawing | Real state → visual mapping |
|---|---|---|
| `light` | Pendant lamp: cord, shade, bulb; light cone below | `power` off → bulb `--ink-3`, no cone. On → bulb `--ember` (warm), radial cone opacity = `brightness/100 × 0.9`, glow blur = `4 + brightness/10` px. `color_temp` (if present) shifts the bulb from ember (warm) toward `#FFE9C7` (cool) |
| `plug` / `switch` | Wall socket face with an LED and a cable leaving it | `power` on → LED phosphor; a dashed "current" line along the cable moves with `stroke-dashoffset` speed ∝ `power_w` (0 W → still, 2,000 W → 1 cycle/0.4 s), and a mono readout "1,180 W". Off → LED dark, line still |
| `thermostat` | Round dial: track ring, current-temperature needle, target arc | Arc from `current_c` to `target_c` (ember when heating up, phosphor when eco, fog when off); needle rotates to `current_c`; the centre shows **21**°C in `--t-metric` with a thin unit; `mode` as a small chip |
| `sensor` | Capsule with two concentric rings | Outer ring fill = humidity %, inner = temperature mapped −10…40 °C; when a new reading arrives, a single shimmer runs around the rings (data motion) |
| `speaker` | Speaker cone in a cabinet; sound waves to the right | `power` on and not `muted` → 1–3 wave arcs, count and amplitude ∝ `volume` (0–33 → 1, 34–66 → 2, 67–100 → 3), looping slowly; `muted` → a diagonal slash, no waves; off → dark cone |
| anything else | `GenericObject`: a rounded module with a status LED and up to two mono readouts of its first readable capabilities | Status LED by status; readouts update |

### 8.4 Direct manipulation (Focus sheet only)

In the Focus sheet (`interactive`), the Object is also a control, with the regular labelled controls beside it (never instead of them):
- Light: drag vertically on the cone to set brightness (keyboard: the slider next to it).
- Thermostat: drag the target arc around the dial.
- Speaker: drag the waves to set volume; tap the cone to mute.
- Plug: tap the socket to toggle.

Drag sends the command on **release** (same as the existing slider rule), with the idempotency-key lifecycle unchanged.

---

## 9. Layout, navigation and the Stage → Dock → Focus system

### 9.1 App frame

```
┌───────────────────────────────────────────────────────────────────────────┐
│ ░ Field (motes, aurora, grain) — behind everything ░                      │
│ ┌──────┐   ┌──────────────── status capsule (glass, top-centre) ────────┐ │
│ │ Rail │   │ ● Live · synced 14:02:11     ⌘K Search      ☾   admin ▾    │ │
│ │ ◉    │   └─────────────────────────────────────────────────────────────┘ │
│ │ ⌂    │                                                                 │
│ │ ◫    │        page content (max-width 1280 px, centred, padded)        │
│ │ ≋    │                                                                 │
│ │ ⇄    │                                                                 │
│ │ ⌁    │                                                                 │
│ │ ──   │                                                                 │
│ │ ⚙    │                                                                 │
│ └──────┘                                                                 │
└───────────────────────────────────────────────────────────────────────────┘
```

- **Orbit Rail** (desktop ≥ 1024 px, `components/shell/OrbitRail.tsx`, replaces `Sidebar`): a floating glass pill, 16 px from the left edge, vertically centred, 64 px wide collapsed, 232 px expanded. Iris `sm` at the top. Icons with labels shown when expanded; collapsed shows tooltips on hover and focus. It expands on hover or focus-within (delay 120 ms) and with a pin button; the pinned state is persisted. The selected item has an ember indicator bar that slides between items (`layoutId="rail-indicator"`). Order: Overview, Devices (Explorer), Groups, Activity, Connect a phone, then a divider, Account, and for admins only, Users and Invites.
- **Status capsule** (`components/shell/StatusCapsule.tsx`, replaces `TopBar`): glass, top-centre, 44 px tall. Left: the sync state from `SyncStatusStore` (dot + text + "synced HH:MM:SS"; click opens the existing sync panel with **Resync now**). Middle: "Search ⌘K" (opens the command palette). Right: theme toggle, motion toggle, account menu.
- **Mobile** (< 1024 px): the existing bottom `TabBar` becomes a floating glass dock (12 px from the bottom, rounded 22 px, 5 slots + More); the status capsule becomes a compact top bar with the Iris `md`.
- Content max-width 1280 px; padding `clamp(16px, 3vw, 40px)`; left offset so the Rail never covers content.

### 9.2 Spacing, radius and elevation

| Token | Value |
|---|---|
| `--s-1 … --s-8` | 4, 8, 12, 16, 24, 32, 48, 72 px |
| `--r-sm` | 10 px (inputs, chips) |
| `--r-md` | 16 px (cards) |
| `--r-lg` | 24 px (sheets, Stage, Rail, Dock) |
| `--r-pill` | 999 px |

Cards: `--surface-raised` at 92% opacity, 1 px `--border`, `--shadow-1`, radius `--r-md`. No coloured card backgrounds. No gradient borders except the Iris ring and the Stage frame.

### 9.3 Overview: Stage → Dock → Focus

This is the signature screen. Route `/` (`pages/DashboardPage.tsx` keeps its role; split it into components under `components/overview/`).

```
SCROLL TOP (Stage expanded)                       SCROLLED (Dock minimised)
┌──────────────────────────────────────────┐      ┌──────────────────────────────────────────┐
│ ◉ AIROID       Good evening              │      │ ◉ [💡][🔌][🌡][🔊][◼]  5 online · 1 off  ▴ │ ← Dock (sticky, glass)
│                5 devices · 4 online      │      ├──────────────────────────────────────────┤
│                                          │      │  Status ring │ Hub card │ Recent activity │
│     💡        🔌        🌡       🔊       │      │  …                                       │
│   Hall     Kettle   Living   Kitchen     │      │  Device Explorer grid                    │
│   light    plug     thermo   speaker     │      │                                          │
│  ─────────────── floor line ──────────── │      └──────────────────────────────────────────┘
└──────────────────────────────────────────┘
```

**Stage** (`components/overview/Stage.tsx`):
- A wide panel (radius `--r-lg`, a thin ember→phosphor gradient line along its bottom edge as the "floor line"), height `min(62vh, 560px)`.
- Top-left: Iris `lg` + greeting ("Good evening" by local time) + a one-line real summary ("5 devices · 4 online · 1 offline").
- Objects stand on the floor line in `stage` size, ordered by group then name, up to 8; if more, the last slot is a "+n more" object that scrolls to the Explorer. Each has its name caption and a state caption ("On · 60%").
- Clicking an Object opens the **Focus sheet** for it.
- Empty: a dim illustration of a lamp and a plug as ghost silhouettes with "Add your first device" (primary) and "Scan the network" (secondary). Never blank.

**Scroll behaviour** (Motion `useScroll({ target: stageRef, offset: ['start start', 'end start'] })` → `progress` 0…1):

| progress | Stage | Objects | Iris |
|---|---|---|---|
| 0 → 0.6 | Height shrinks to 30%, opacity of greeting 1→0 | Scale 1 → 0.42, move up, spacing tightens | Stays `lg`, fades its wordmark |
| 0.6 → 1 | Becomes the **Dock**: sticky strip below the capsule, 64 px tall, glass | Each Object morphs into a 40 px chip (`layoutId={'obj-' + id}`) with a status ring | Flies into the Dock's left slot as `sm` (`layoutId="iris"`) |

The Dock also has a chevron button (▴/▾) to expand back to the Stage without scrolling (scrolls to top). Keyboard: Dock chips are buttons, arrow keys move between them, Enter opens the Focus sheet. Reduced motion: no scaling; the Stage is a normal section, and a plain sticky Dock appears once it is scrolled out of view (IntersectionObserver), with no morph.

**Focus sheet** (`components/overview/FocusSheet.tsx`), the "maximised view":
- Opens from a Stage Object, a Dock chip or a device card, with a **shared-element transition**: the Object grows from where it was into the sheet (`layoutId={'obj-' + id}`), `spring.gentle`.
- Desktop: a centred sheet 880 px wide; mobile: full-height bottom sheet with a drag handle (drag down past 30% to close, `spring.soft`).
- Left: the Object at `focus` size, `interactive`. Right: the device's labelled controls (`CapabilityControl`), the reported vs desired values, the latest 5 commands, and "Open device page" (→ `/devices/:id`).
- It is a dialog: `role="dialog"`, `aria-modal`, labelled by the device name, focus trapped, Escape closes, focus returns to the opener. The URL gains `?focus=<deviceId>` so back closes it and it can be linked.

### 9.4 Other screens (what changes)

| Screen | Treatment |
|---|---|
| Overview (below the Stage) | Three-column band: **Status ring** (ECharts, §10), **Hub card** (version, uptime, URLs, this browser's sync), **Recent activity** (latest 6 events as a vertical "river" with small type glyphs). Then the **Device Explorer** grid. Entrances and card moves: §22.4 |
| Overview, Rooms view `/?room=<groupId>` | One sideways page per device group, large tiles (§22.5) |
| Devices (Explorer, also the lower Overview) | Grid of **object cards**: Object `card` size on top, name `--t-h3`, state caption, the most useful control inline (toggle for power; nothing else inline). Search and filters (type, status, group) as chips above; a live result count. Category/group grouping stays (URL-based) |
| Device page `/devices/:id` | Header: Object `stage` size + name `--t-h1` + status badge, and "Previous" / "Next" device in the same group (also `[` and `]`; 32 px sideways slide, Motion). Then two columns: controls (left), **Reported vs Desired** table + **Command latency** chart + command history (right). Metadata and danger zone at the bottom |
| Activity `/events` | Top: two charts side by side, **Events over time** (stacked bars by type) and **Command outcomes** (donut). Below: the filterable timeline (existing filters and paging), rows aligned as type glyph · description · device · time |
| Groups | Group cards show their members' Objects in a row at `dock` size (real members), the name, and the member count |
| Connect a phone `/connect` | The QR code inside a glowing "portal" ring (Iris-like rings around it, ambient slow rotation; the QR itself stays on a white quiet zone and never moves). Big mono URL with copy |
| Add device | Profiles shown as Object previews (the real profile's default look, labelled "Preview"). Discovery candidates appear with fade-up as they are found |
| Account / Admin | Calm: no Objects, no charts. Cards with clear sections. Sessions list rows with a client glyph (browser / phone). Danger actions in a separated "danger zone" card with a rose top border |
| Auth (sign-in, sign-up, setup, join, reset) | The "First light" scene (§22.3): fog and Iris beside the form card on desktop, above it on a phone. Where fog does not run, the full-screen Field (more motes: count × 1.4). Iris behaviours from §6.4 (password lids). Setup success runs the celebration |
| Welcome `/welcome` (signed up, no network) | In the auth scene: "Join a network" and "Start my own" (ADR-0016) |
| Networks | Calm, like Account: members, approvals, roles, join code (shown once), name, delete with slide-to-confirm (§21). A network switcher sits in the status capsule when there are two or more |
| Empty states | Always an illustration (a dim Object silhouette or the Iris) + one sentence + one primary action. Never a blank panel or "No data" alone |
| Loading | Skeletons shaped like the real content, with a slow shimmer (1.6 s; static under reduced motion). No centred spinners, except inside buttons |
| Errors | Inline, next to what failed: rose left border, the server's message verbatim, "Try again" only when safe |

---

## 10. Data visualisation (Apache ECharts)

### 10.1 Honesty rules (from ADR-0009, kept)

Plot only data the hub returns. Label exactly what the chart covers. If there isn't enough data, show the chart's empty state (an illustration + "No commands yet for this device"), never a placeholder series.

| Chart | Where | Real source | Label |
|---|---|---|---|
| **Status ring** | Overview | Device store counts: online / offline / unknown | "Devices by status" + the numbers as text beside the ring |
| **Events over time** | Activity | Up to the latest 500 events from `GET /events` (paged with `before` until 500 or the end), bucketed per hour (≤ 48 h span) or per day | "Last N events · since <first event time>" |
| **Command outcomes** | Activity | The same events, `command.succeeded` vs `command.failed` (status failed / timed_out / rejected from the payload) | "Outcomes of the last N commands" |
| **Command latency** | Device page | `GET /devices/:id/commands` (latest 50): `completedAt − createdAt` per finished command, coloured by status | "Response time of the last N commands" |
| **Live readings** | Device page and Focus sheet, sensors and plugs only | Values from `device:updated` events received **since this page was opened**, kept in memory (max 300 points per capability) | "Live since 14:02 · not stored" |

A durable history (e.g. a temperature trend over a day) needs a backend history endpoint. That is **future work** (CCR) and must not be approximated.

### 10.2 Setup

- Package `echarts` v6, **tree-shaken**: `import * as echarts from 'echarts/core'` plus only `BarChart, PieChart, LineChart, ScatterChart`, `GridComponent, TooltipComponent, LegendComponent, DatasetComponent, AriaComponent`, `CanvasRenderer`.
- One wrapper, `web/src/components/charts/EChart.tsx` (init on mount, `setOption` on change, `resize` via ResizeObserver, `dispose` on unmount, `notMerge: false`, `lazyUpdate: true`), loaded with `React.lazy` so ECharts lives in its own chunk that only chart screens download.
- One theme bridge, `charts/theme.ts`, `buildTheme()`, which reads CSS variables at runtime (text, muted, border, status colours, fonts) and re-applies on theme change. Charts never hard-code colours.
- Style: no chart borders, no grid lines except a faint horizontal baseline (`--border`), axis labels in `--t-small` `--text-muted`, tooltips as glass cards (`--glass`, `--r-sm`, mono values). Bars have a 4 px top radius. The donut ring is 14 px thick with rounded caps; the centre shows the total in `--t-metric`.
- Animation: ECharts' own initial animation 600 ms `cubicOut`; off under reduced motion (`animation: false`).
- **Accessibility:** `aria: { enabled: true }` plus, under each chart, a visually-hidden `<table>` (or a "Show data" disclosure) with the same numbers. The chart container has `role="img"` and an `aria-label` summary ("12 succeeded, 2 failed, 1 timed out").

---

## 11. Accessibility and preferences

1. **Contrast:** §3.5. Glows never sit behind text.
2. **Focus:** `:focus-visible { outline: 2px solid var(--focus); outline-offset: 3px; border-radius: inherit; }` everywhere, including Objects in the Stage/Dock, chart "Show data" buttons and Rail items. Never remove outlines.
3. **Targets:** ≥ 44 × 44 px for touch controls; Dock chips 44 px including padding.
4. **In-app preferences** (status capsule menu, stored like the theme): Theme (System / Night / Daylight) and **Motion** (System / Full / Reduced). "Reduced" behaves exactly like the OS setting. A third, **"Calm Field"** switch turns off only the background motion (motes still, aurora still) for users who like the rest.
5. **`prefers-contrast: more`:** remove the grain, aurora and glows; borders become `--border-strong`; glass becomes solid `--surface-raised`.
6. **`forced-colors: active`:** Objects fall back to `CanvasText` strokes; status text remains. Don't fight the system colours.
7. **Screen readers:** the Field, PulseLayer and Iris graphics are `aria-hidden`. Live regions (existing) announce command results and sync changes once, politely.
8. **No information by motion alone**, and nothing flashes more than 3 times per second.

---

## 12. Performance budgets and build

| Budget | Limit |
|---|---|
| Initial JS (entry + the Overview route), gzip | ≤ 260 KB, containing no `gsap`, `lenis`, `vanta` or `three` |
| Fog chunk (`vanta` + `three`), gzip | ≤ 150 KB |
| All GSAP chunks together, gzip | ≤ 65 KB |
| Charts chunk (ECharts subset + our charts), gzip | ≤ 230 KB, loaded only by chart screens |
| CSS total, gzip | ≤ 45 KB |
| Fonts | Latin subsets only, variable woff2 (≈ 3 × 40–60 KB), `font-display: swap` |
| Field cost | < 2 ms per frame at 140 motes on this Mac; no long tasks > 50 ms during idle |
| Layout shift | CLS < 0.05 (reserve sizes for the Stage, charts, Objects) |

How:
- Route-level code splitting with `React.lazy` for every page except sign-in and Overview.
- ECharts only through the lazy `EChart` wrapper.
- `motion/react` imported only where used (it tree-shakes); prefer `m` components with `LazyMotion features={domAnimation}`, loading `domMax` (layout animations) where the Stage/Dock/Focus needs it.
- `lenis`, `gsap`, `vanta` and `three` load lazily after first paint, each imported only in its owner files (ADR-0017, ESLint).
- The CSP does not change for these libraries, and sign-in, sign-up and Overview work with every decorative chunk blocked.
- A bundle check script, `scripts/bundle-budget.mjs` (coordinator-owned, wired into G3), reads `web/dist`, gzips each chunk and fails over budget. It reads sourcemaps to tell which libraries a chunk holds.

---

## 13. Definition of done (every card)

Check each screen you touched, and save screenshots to `reports/ui-002/<card>/`:

- [ ] Desktop 1440 px and phone 375 px, **Night and Daylight**.
- [ ] Reduced motion (OS) and Motion = Reduced (in-app): nothing moves without a user action, nothing is hidden, the background is still drawn.
- [ ] Keyboard only: reach and operate everything; focus visible; dialogs trap and return focus.
- [ ] States: loading, empty, error, offline device, unknown device, pending command, succeeded, rejected, stale sync, reconnecting, member vs admin.
- [ ] Real data only: no sample values, no invented chart data, Objects match the reported state.
- [ ] No CSP violations in the browser console; the offline scan is green; no network request leaves the hub.
- [ ] `scripts/verify.sh --scope web --level merge` green; the Playwright chromium project green after a full build; the contrast test green.
- [ ] Bundle within §12 (run the budget script once it exists).
- [ ] The §16 anti-generic checklist passes.

---

## 14. Implementation cards (UI-002 wave)

Order: **UI2-01 first** (everything depends on its tokens). Then **02, 03, 04, 05, 07 in parallel** (disjoint folders). Then **06** (needs 03, 04, 05). Then **08** (page passes, needs all). **09** last. Each card: one agent, its own worktree, `feature/<id>`, small commits `<ID>: <what>`.

Before the wave, the coordinator adds the dependencies (`motion@^15`, `echarts@^6.1`, `@fontsource-variable/unbounded`, `@fontsource-variable/instrument-sans`, `@fontsource-variable/jetbrains-mono`) and writes ADR-0010. Agents never edit `package.json` or the lockfile.

### UI2-01 Foundations: tokens, fonts, base styles
- **Read:** §2, §3, §4, §7.1–7.2, §9.2, §11.
- **Own:** `web/src/styles/tokens.css` (new), `web/src/styles/base.css` (new), `web/src/main.tsx` (font imports and CSS imports only), the `:root` blocks at the top of `web/src/styles.css`, `web/src/lib/motionTokens.ts` (new), `web/src/lib/theme.tsx` / `themeCore.ts` (motion preference + Calm Field preference), `web/tests/unit/contrast.test.ts`.
- **Do:**
  1. Write all tokens from §3.1–3.3, §4.1, §7.1, §9.2 in `tokens.css` (Night in `:root, :root.dark`; Daylight in `:root.light` and the `prefers-color-scheme: light` fallback).
  2. Map old variables in `styles.css` to the new aliases (§3.3) and delete the old palette values.
  3. `base.css`: body font, type scale classes (`.t-hero`, `.t-h1`, … `.t-mono`, `.metric` + `.unit`), focus ring, selection colour (ember at 30%), scrollbar styling, `text-wrap` rules, reduced-motion and `prefers-contrast` overrides.
  4. Add the font imports to `main.tsx`.
  5. Extend `ThemeProvider` with `motion: 'system' | 'full' | 'reduced'` and `calmField: boolean`, persisted with the same guarded storage, exposing `useMotionPreference()` and putting the classes `.motion-reduced` / `.calm-field` on `<html>`.
  6. Wrap the app in `MotionConfig` (§7.2).
  7. Extend the contrast test to every pair in §3.5 for both themes.
- **Accept:** every existing screen renders with the new palette and fonts in both themes; the contrast test passes; there are no raw hex colours left in `styles.css` except inside `tokens.css`; web tests green.

### UI2-02 The Field
- **Read:** §5, §7, §11.
- **Own:** `web/src/components/ambient/**` (`AmbientField.tsx`, `motes.ts`, `fieldBus.ts`, `ambient.css`), the one line mounting `<AmbientField/>` in `web/src/App.tsx`, `web/tests/unit/motes.test.ts`, `web/tests/ui/ambient.test.tsx`.
- **Do:** layers 1–4 exactly as in §5; motes from the §5.3 skeleton; pause on hidden; the static frame under reduced motion and Calm Field; theme colours via a MutationObserver; the `fieldBus` ripple/wave API with the §5.2 rate limits; subscribe to the sync store for slow-down and waves.
- **Accept:** the background is never blank (screenshot every route); unit tests cover mote stepping, link alpha, rate limits and the static frame; no measurable idle CPU when the tab is hidden; the offline scan is green.

### UI2-03 The Iris (logo)
- **Read:** §6, §7, §11.
- **Own:** `web/src/components/brand/**` (`Iris.tsx`, `Wordmark.tsx`, `irisState.ts`, `brand.css`), `web/public/favicon.svg`, `web/public/apple-touch-icon.png`, `web/index.html` (title + icon links only), tests `web/tests/ui/iris.test.tsx`, `web/tests/unit/irisState.test.ts`.
- **Do:** the SVG structure in §6.1; sizes in §6.2; `irisState.ts` as a pure function `(sync, onlineCount, lastCommandResult, passwordFocused) → IrisVisualState`, unit-tested; behaviours in §6.3–6.4 (pointer follow with a Motion spring, blink scheduler, password lids, celebration); the `layoutId="iris"` wrapper; an `IrisContext` so password fields can report focus (`usePasswordPrivacy()` hook used by `PasswordFields.tsx`; editing that one line is allowed).
- **Accept:** every §6.3/6.4 row has a test (state → visual); satellites equal the online count; reduced motion is still but still state-coloured; the button is accessible; favicon shows in the tab.

### UI2-04 Shell: Orbit Rail, status capsule, mobile dock, page transitions
- **Read:** §7.3, §7.5, §9.1, §11.
- **Own:** `web/src/components/shell/**`, `web/src/components/Layout.tsx`, `web/src/components/ConnectionIndicator.tsx`, `web/src/components/widgets/CommandPalette.tsx` (restyle only), `web/src/app/AppRoutes.tsx` (`AnimatePresence` + `React.lazy` + `ScrollRestoration` only), shell tests.
- **Do:** OrbitRail replacing Sidebar (expand on hover/focus, pin, sliding indicator, admin-only items); StatusCapsule replacing TopBar (sync text + panel + Resync now, search, theme and motion toggles, account menu); the mobile floating dock from TabBar; page transitions (§7.3); lazy routes (§12).
- **Accept:** all existing shell tests pass (adapt selectors, don't weaken assertions); keyboard navigation through the Rail; the admin-only items stay hidden for members; there is no layout shift when the Rail expands (it overlays content).

### UI2-05 Device Objects
- **Read:** §3.4, §7.3, §8, §11.
- **Own:** `web/src/components/objects/**` (one file per type + `DeviceObject.tsx`, `GenericObject.tsx`, `describe.ts`, `objects.css`), `web/src/pages/DesignGalleryPage.tsx` (a **dev-only** route `/design` registered behind `import.meta.env.DEV`, showing every Object in every state with clearly labelled sample devices), tests `web/tests/ui/objects.test.tsx`, `web/tests/unit/describe.test.ts`.
- **Do:** the catalogue in §8.3 with the shared rules in §8.2; state→attribute mapping functions are pure and tested (e.g. `lightConeOpacity(brightness)`, `plugFlowPeriod(watts)`, `speakerWaves(volume, muted)`); value tweens with Anime; loops gated by visibility; the pending ghost; `aria-label` from `describe()`.
- **Accept:** each type renders correctly for on/off/offline/unknown/pending at all 4 sizes in the gallery (screenshots); the mapping functions are unit-tested at their boundaries; an unknown type renders `GenericObject`; no loop runs off-screen.

### UI2-06 Overview Stage → Dock → Focus sheet, and the Pulse
- **Depends on:** 03, 04, 05 merged.
- **Read:** §6.2, §7.3–7.5, §8.4, §9.3.
- **Own:** `web/src/components/overview/**` (`Stage.tsx`, `Dock.tsx`, `FocusSheet.tsx`, `overview.css`), `web/src/components/ambient/PulseLayer.tsx` + `pulseBus.ts`, `web/src/pages/DashboardPage.tsx`, `web/src/app/useCapabilityCommand.ts` (calls into `pulseBus` only), tests.
- **Do:** the scroll table in §9.3 with `useScroll`/`useTransform`; shared `layoutId`s for Objects and the Iris; the Dock with keyboard roving focus; the Focus sheet as a dialog with `?focus=` URL state, a drag-to-close bottom sheet on mobile and direct manipulation (§8.4); the Pulse (§7.4) wired to command send and resolve.
- **Accept:** a Playwright spec scrolls Overview and asserts the Dock appears with one chip per device; opening the Focus sheet from a Dock chip, Escape closes it and focus returns; a command from the Focus sheet shows Sending… then the confirmed state (and a rejected command shows the server message); reduced motion has no scroll scaling. Existing dashboard tests pass.

### UI2-07 Charts (ECharts)
- **Read:** §10, §11, §12.
- **Own:** `web/src/components/charts/**` (`EChart.tsx` lazy wrapper, `theme.ts`, `StatusRing.tsx`, `EventsOverTime.tsx`, `CommandOutcomes.tsx`, `CommandLatency.tsx`, `LiveReadings.tsx`, `liveBuffer.ts`, `aggregate.ts`), tests. Do **not** place the charts in pages (UI2-08 does); export them.
- **Do:** tree-shaken ECharts setup; the theme bridge reading CSS variables; `aggregate.ts` with pure, tested bucketing (`bucketEvents(events, now)`, `outcomeCounts(events)`, `latencies(commands)`); `liveBuffer.ts` (a per-capability ring buffer fed from the store, cleared on reload); a visually-hidden data table under each chart; empty states; `animation: false` under reduced motion.
- **Accept:** the aggregation functions are unit-tested with fixtures; the build shows ECharts only in a separate chunk; each chart has an accessible summary and a data table; charts recolour on theme switch.

### UI2-08 Page passes
- **Depends on:** 01–07 merged.
- **Read:** §9.4, §10.1, §13, §16.
- **Own:** `web/src/pages/**` (except DashboardPage), `web/src/components/**` not owned by earlier cards (DeviceCard → object card, CapabilityControl styling, CommandHistory, QrCode portal, ConfirmDialog, forms, ToastViewport, empty/loading/error components), `web/src/styles.css` (page sections), `harness/e2e/web/**` (selector updates only, no weaker assertions).
- **Do:** every row of the §9.4 table, using the components from 02–07. Replace remaining generic patterns (§16).
- **Accept:** the §13 checklist for every route with screenshots; the full Playwright chromium suite green; the offline scan green.

### UI2-09 QA, budgets and polish
- **Depends on:** 08.
- **Own:** test files, `reports/ui-002/**`, `docs/ledger-notes/UI2-09.md`; propose (don't edit) script changes.
- **Do:** run §13 across the whole app; measure the §12 budgets and Field frame cost (Chrome performance trace via Playwright `tracing`), report numbers; check CSP in the console on every route; fix small visual bugs inside `web/**`; list anything bigger as findings.

---

## 15. Recipes (start from these)

**Theme-aware CSS variable read (charts, Field):**
```ts
export const cssVar = (name: string, el: Element = document.documentElement) =>
  getComputedStyle(el).getPropertyValue(name).trim();
```

**Visibility-gated loop (Objects, Field):**
```ts
export function useVisibleLoop(ref: React.RefObject<Element>, active: boolean, tick: (dt: number) => void) {
  // runs tick via rAF only while: active && element intersecting && !document.hidden && motion allowed
}
```

**Scroll progress for the Stage:**
```tsx
const stageRef = useRef<HTMLElement>(null);
const { scrollYProgress } = useScroll({ target: stageRef, offset: ['start start', 'end start'] });
const objectScale = useTransform(scrollYProgress, [0, 0.6], [1, 0.42]);
const docked = useTransform(scrollYProgress, (p) => p > 0.6);
```

**One-owner rule in practice:** if Motion animates an element's `transform`, Anime.js must not animate that element's `transform` (animate an inner `<g>` instead).

**Never hidden by default:**
```tsx
// wrong: <div className="card" style={{ opacity: 0 }}>   // stays invisible if JS stalls
// right: <motion.div initial={isNew ? { opacity: 0, y: 12 } : false} animate={{ opacity: 1, y: 0 }}>
```

---

## 16. Anti-generic checklist (reject these in review)

| Generic pattern | Do this instead |
|---|---|
| Identical tiles with an icon and a device name | Object cards: the device drawn in its real state, the name as a caption |
| Inter/Roboto/system font everywhere, weights 400/500/600 | Unbounded display (700–800) vs Instrument Sans body (400) vs JetBrains Mono data |
| Flat grey or white page background | The Field (§5) on every route |
| Default blue primary buttons | Ember actions with a soft ember glow on hover; phosphor reserved for live |
| Purple/blue gradient hero | Ink + ember + phosphor; gradients only in the Iris ring and the Stage floor line |
| Centred spinner | Content-shaped skeleton with a slow shimmer |
| "No data" text alone | Illustration + one sentence + one action |
| Random entrance animations on every render | Motion only on first load (staggered, max 8), on user action, or on real events |
| Status shown only by a coloured dot | Dot + text label + Object treatment |
| Uppercase tracked labels everywhere | `--t-label` only for form labels and eyebrows |
| Drop shadows on everything | Hairline borders + one soft shadow; strong shadow only for dialogs/sheets |
| Charts with fake trend lines or "demo" data | Real sources only (§10.1), with an empty state |
| Emoji as icons | AIROID's inline SVG icons and Objects |

---

## 17. Open items (owner decisions, not for agents)

1. A durable telemetry history endpoint (for day-long sensor and power trends) — needs a backend card and a contract change.
2. Android visual alignment with this design (palette, fonts, Objects) — a separate AND card after UI-002.
3. Sound design (soft click on confirm) — out of scope unless requested.

---

## 18. Groups as separate clusters, group actions, and the activity journey (Wave 5C, ADR-0011)

Groups are **exclusive**: a device is in at most one group. Everything below treats a group as a separate unit. "Ungrouped" is shown as its own cluster, always last, and only when it has devices.

### 18.1 Overview Stage: one cluster per group

The Stage (§9.3) shows **clusters**, not one flat row:

- A cluster is a rounded `--r-lg` frame inside the Stage, with a header row: group name (`--t-h3`), the member count, a status summary ("3 on · 1 offline"), and a **group action** button ("All off", or "All on" when everything is off; menu for more, §18.3).
- Members stand on the cluster's own floor line as Objects. Cluster frames use `--surface` at 60% with a 1 px `--border`; the active (hovered/focused) cluster's floor line brightens to the ember→phosphor gradient.
- **Compaction decision** (the Stage chooses the layout from the number of clusters `n` and members `m` on screen; recompute on resize and when groups change):

| Clusters on screen | Desktop (≥ 1024 px) | Tablet (640–1023 px) | Phone (< 640 px) |
|---|---|---|---|
| 1 | One wide cluster, Objects at `stage` size | Same | Same, Objects wrap in 2 columns |
| 2–3 | **Side by side**, widths proportional to member count (min 280 px each) | 2 per row | Stacked |
| 4–6 | **Grid**, 3 columns; Objects at `card` size | 2 columns | Stacked, horizontal scroll of Objects inside each cluster |
| 7+ | Grid, 3 columns, each cluster shows up to 4 Objects + "+n" | 2 columns | Stacked list of cluster headers; tap expands |

- Within a cluster, Objects wrap in rows; never more than 6 per row on desktop.
- The **Dock** (§9.3) groups chips by cluster: a short group label, its chips, then a thin divider before the next group. When the Dock overflows its width, each group collapses to a single "group chip" (stacked mini-avatars of its members + count) that expands on hover/focus. Keyboard: arrow keys move across chips and group chips; Enter on a group chip opens the **group Focus sheet**.
- The scroll-compaction animation (§9.3) keeps working per cluster: each cluster frame shrinks with the Stage and its members fly to their Dock chips (`layoutId` per device, `layoutId={'grp-' + id}` per cluster header).

### 18.2 The Focus sheet for a group

Opening a cluster header or group chip opens the Focus sheet in **group mode**:

- Header: group name, description, member count, status summary, and the group actions (§18.3).
- Body: the members as interactive Objects in a grid (`card` size), each with its own state caption and pending ghost. Tapping one switches the sheet to that device (with a back arrow to the group).
- Results of a group action appear **per member**: each Object shows its own pending ghost, then its own bloom or shake, and a summary line updates live: "4 of 5 done · 1 failed (Porch light: device offline)".
- Same dialog rules as §9.3: focus trap, Escape, `?focus=group:<id>` in the URL.

### 18.3 Group actions (UI)

- Offered only for capabilities that at least one member can write. Order: **All on / All off** (power), then one slider per shared numeric capability ("Brightness for 3 lights"), then enum choices shared by members.
- Before sending, show what will happen: "Sets brightness to 60% on 3 lights. 2 devices don't have brightness and are skipped." Confirm only for actions affecting more than 5 devices.
- Send `POST /groups/:id/commands` with one fresh idempotency key; reuse it only for automatic retries of that same attempt (ADR-0005 addendum).
- Pulses (§7.4): one Pulse per submitted member, staggered 40 ms; skipped members get none.
- Never show the group as "done" until every submitted member has a final result.

### 18.4 Moving a device between groups

- Every group picker (Add device, Edit device, Groups page membership editor) is **single-choice**: a radio list plus "No group".
- Choosing a group for a device that is already in another group shows a confirmation dialog: "Move **Hall light** from **Kitchen** to **Living room**?" with "Move" (primary) and "Cancel". The Groups page member editor shows devices already in another group with a small "in Kitchen" tag; selecting one triggers the same confirmation.
- After a move, both clusters animate: the Object leaves its old cluster (fade/scale out) and arrives in the new one (fade/scale in), `spring.soft`.

### 18.5 The activity journey

The Overview "Recent activity" panel and the Activity page header become a **journey**: what happened so far, as a living path.

**Composition (`components/journey/`):**
- A horizontal path (desktop) / vertical path (phone) drawn as a thin line in `--border-strong`, with a **step** per real event. Each step shows: a mini Object (`dock` size) of the device as it is **now** (or a hub glyph for server events), the event glyph, one line of text (the existing event description), and the relative time.
- **Lanes:** one lane per group (label at the lane start), plus "Ungrouped" and "Hub" lanes, only when they have events. Lanes are stacked; steps align on a shared time axis so you can read "the kitchen light changed, then the hallway plug went offline".
- **Live, in-frame motion:** when a new event arrives (WebSocket → event list refetch, or a `device:updated` / `command:result` followed by a small refetch of `/events?limit=20`), its step **enters at the head** of its lane: the path extends (line drawing, 280 ms), the step's Object scales in with `spring.snappy`, and older steps slide along. The head of each lane has a soft phosphor glow that pulses once per new event.
- **Auto-compact:** the journey keeps the newest ~12 steps per lane at full size. Older steps compress into a "trail": smaller dots with no text, merged per 5 minutes into one dot with a count, and finally into one summary pill ("38 earlier events since 13:02"). Hover/focus on a trail dot shows its events in a tooltip; clicking the summary pill goes to the Activity page filtered to that lane.
- **Overview panel size:** the panel shows the last 30 minutes or last 20 events (whichever is fewer) and compacts the rest. On the Activity page the journey sits above the existing filterable timeline (which stays the precise record) and shows the loaded events.
- **Honesty:** steps are real events in server order; the lane is the device's *current* group (label: "Lanes show each device's current group"). Never animate an event that didn't happen; never reorder events for the animation.
- **Reduced motion:** no path drawing, no sliding: new steps appear in place; compaction still applies.
- **Accessibility:** the journey is a `role="list"` per lane with `aria-label="Kitchen activity"`; each step is a `listitem` with the full text and time; a polite live region announces new steps at most once per 5 s ("Hall light turned on").

### 18.6 Activity and Events follow groups

- Activity page filters gain **Group** (single choice, from `GET /groups`, plus "Ungrouped"), sent to the server as `groupId` (ADR-0011). Ungrouped is filtered client-side from loaded events.
- The events-over-time chart can split by group (stacked by lane) via a toggle "By type / By group".
- Each timeline row shows the device's current group as a small tag.

---

## 19. Drag-and-drop membership (Wave 5D, ADR-0012)

### 19.1 The Groups board (web)

The Groups page becomes a **board**:

- **Layout.** A responsive grid of group zones, then an **Ungrouped** tray, then a **New group** zone. On desktop the zones form columns of about 300 px that wrap; on a phone they stack, and the Ungrouped tray is a sticky bottom sheet while dragging.
- **Zone.** A panel with the group name, member count and status summary, its group actions (§18.3), and its members as **chips**. A chip is a `dock`-size Object plus the device name and a drag handle (a 6-dot grip, `aria-hidden`). The whole chip is draggable; tapping the name opens the device. Rename, description and Delete stay in the zone's header menu. The old "Members" checkbox editor is removed; the zone itself is the editor.
- **New group zone.** A dashed zone: "Drop devices here to start a group". On drop, its title turns into an inline name field (focused, Enter creates, Escape cancels and puts the devices back). It can also still be filled by typing a name first.
- **Selecting several devices.** Each chip has a checkbox, shown on hover/focus and always shown on touch. Shift-click selects a range and Cmd/Ctrl-click toggles one. Dragging any selected chip carries the whole selection: the ghost is a stack showing the first chip and "+n".

### 19.2 How dragging looks and moves (one owner per element: Motion)

| Phase | What the user sees |
|---|---|
| Pick up | After a 4 px move with the pointer (or a 250 ms long press on touch), the chip lifts: scale 1.04, shadow `--shadow-2`, cursor `grabbing`. The original spot keeps a dashed placeholder. |
| Move | The ghost follows the pointer. The zone under it highlights: 2 px ember outline and a soft fill. The zone the device came from shows "Leaving Kitchen". The page and long zones auto-scroll near their edges. |
| Over a zone | The chips inside part to show where the device will land (Motion `layout`). Members stay sorted by name, so this only previews the position. |
| Drop | The ghost flies into place (`spring.soft`, `layoutId` per device), and both zones update their counts. Each moved device gets one Pulse (§7.4). |
| Cancel | Escape, or a drop outside any zone, flies the chip back. |
| Error | The chip flies back, shakes once, and the zone shows the error inline. |

**Toast** (existing ToastViewport): "Moved **Hall light** to **Living room** · Undo", or "Moved 3 devices to Kitchen · Undo", or "Removed **Hall light** from Kitchen · Undo". Undo lasts 8 s.

**Reduced motion:** no lift, no flying; the zone highlight and the toast remain.

### 19.3 Keyboard and screen readers

- **Moving with the keyboard.** Focus a chip (or a selection) and press Space or Enter to pick it up. The live region says "Picked up Hall light. In Kitchen. Use arrow keys to choose a group, Space to drop, Escape to cancel." Arrow keys or Tab move the target between zones in board order, announcing "Over Living room, 4 devices". Space drops ("Moved Hall light to Living room. Undo available."), Escape cancels ("Cancelled. Hall light stays in Kitchen.").
- **Menu alternative.** Every chip also has a "Move to…" menu (a button inside the chip), the alternative to dragging for pointer users who cannot drag.
- **Semantics.** Each zone is a `role="group"` labelled with the group name; chips are buttons with `aria-describedby` pointing at the instructions.

### 19.4 Overview Arrange mode

- **Entering.** The Stage head gets an "Arrange" toggle (icon + label; shortcut `A` while the Stage has focus). While arranging, a thin top banner shows "Arranging groups · Done", and Objects stop acting as controls. Clusters and the Ungrouped cluster become drop zones, and a "New group" cluster appears at the end.
- **Same behaviour as the board.** Dragging, selecting, keyboard moves and Undo work as on the Groups board, using the same engine. The cluster layout (§18.1) recomputes after each drop, and members animate between clusters.
- **Leaving.** Pressing Done or Escape (when nothing is being dragged), or leaving the route, ends Arrange mode.

### 19.5 Android

On Android, a long press on a member chip starts platform drag and drop. Group sections, Ungrouped and New group are drop targets and highlight while hovered. A drop calls `addGroupMembers` or `removeGroupMember` and shows a Snackbar with "Undo". Each chip also has the accessibility actions "Move to *group*", "Remove from group" and "Move to new group…".

---

## 20. Effects pass (Wave 5E, owner request)

The owner asked for five things:
- a landing-spot preview on the Overview Stage;
- a **Warp** background, only when fresh activity arrives or the page loads or reloads;
- an **interactive hover button** to make navigation clearer;
- a **ripple** to replace the default blue hyperlinks;
- **Border Beam** and **Ripple** rings where they fit.

The upstream sources are in [`references/magic-ui-effects.md`](references/magic-ui-effects.md). Every effect is ported into our system:
- plain CSS with our tokens, plus Motion where something moves;
- no Tailwind or shadcn;
- no new packages;
- CSP-safe: no inline `style` attribute in server HTML, but setting CSS custom properties from code (CSSOM or React `style` with `--vars`) is fine;
- reduced motion and the Calm field preference are always respected.

Primitives live in `web/src/components/ui/` (the shadcn convention), so feature code imports small, documented building blocks. Each one gets a section in the dev-only `/design` gallery.

### 20.1 Landing-spot preview on the Overview Stage (Arrange mode)

While a device is dragged over a cluster, an empty slot opens where it will land. Members are sorted by name, so the slot sits at the device's alphabetical position. The slot has the same size as an Object slot, a dashed outline and the device's name in faint text. Neighbours slide aside with Motion `layout="position"` (`spring.snappy`).

If several devices are dragged, the slot shows a stack with "+n". The source cluster keeps a dashed placeholder where each device was. The cluster layout must not jump: the slot is counted in the cluster's row width only while hovering. The Groups board's `MemberList` slot is the model to follow.

With reduced motion, the slot appears without animation. Keyboard moves (arrow keys choosing a cluster) show the same slot.

### 20.2 Warp (`ui/WarpBackground.tsx`)

**What it looks like.** The upstream perspective tunnel: four grid planes with travelling beams.
- The grid colour is `--border`.
- The beams use the ember, phosphor and saffron tokens plus the device palette, picked deterministically per beam. There are no random hues.
- The beams run at 40–60 % opacity under a soft vignette, so content stays readable.

**When it plays.** Only on these two occasions:

1. **Page load or reload.** It plays on the first authenticated render after a full page load, not on client-side route changes. A full-viewport warp sits behind the content and above the Field, plays for about 2.4 s, then fades out over about 600 ms, leaving the normal Field.
2. **Fresh activity.** When new events arrive over realtime, the Recent activity journey panel gets a contained warp burst behind its content, about 1.6 s plus a fade. The Activity page journey gets the same. It plays at most once every 15 s, and never in a hidden tab.

**When it never plays.**
- Never when reduced motion or Calm field is on.
- Never while a drag is in progress.
- Never while the page is loading data with skeletons. In that case it waits until the content has painted, so CLS stays ≤ 0.02.

**Cost.** Everything moves by transform only. The component is mounted only while a burst is playing and unmounted afterwards, so there are no idle beams. Each plane has at most 3 beams.

### 20.3 Interactive hover button for navigation (`ui/NavButton.tsx`)

This is the upstream behaviour:
- a small ember dot sits before the label;
- on hover or keyboard focus, the dot grows to fill the pill with `--ember`;
- the label slides out to the right;
- a duplicate label with an arrow slides in, in `--on-ember`.

**Fit to our system.** Width follows the label (no fixed `w-32`). Radius is `--r-pill`, and the arrow is our `Icon name="arrow-right"`. Duration is 300 ms with `ease.out`. With reduced motion, the colour changes instantly and nothing slides.

**API.** It renders a router `<Link>` when given `to`, and a `<button>` otherwise. Its accessible name is the label alone; the duplicate label and the arrow are `aria-hidden`.

**Where.** Every control whose job is to **go somewhere**:
- page-level calls to action, such as "Add a device" and "Connect a phone";
- "All events" and "Open Groups";
- empty-state calls to action;
- "View device" in sheets;
- "Back to …" links.

Not for actions such as All on or Save, not for icon-only rail items, and not for form submits.

### 20.4 Ripple links (`ui/RippleLink.tsx` and `ui/ripple.ts`)

**Replacing the blue links.** No default blue underlined links remain anywhere. Text links (device names on the Groups board, links in the timeline and journey, "Learn more") use `--ink` with a 1 px underline in `--border-strong`. On hover the underline turns `--ember`, and focus shows the standard focus ring. Visited links keep the same colour.

**The ripple.** On pointer down, a ripple of `--ember` at 28 % spreads from the click point: about 600 ms, `ease.out`, clipped to the link's box. The ripple is a shared `attachRipple(el)` helper that CSS-styled buttons can use too. The same helper is applied to `.btn` and `.btn-primary` for a tactile click.

**Implementation rules.**
- Ripple spans are created and removed with the DOM API. No React state per ripple.
- No ripple for keyboard activation. Enter or Space shows the focus ring only.
- `RippleLink` wraps the router `Link`, so client-side navigation is unchanged.
- A global base style for `a` covers any link that doesn't use `RippleLink`.

### 20.5 Border Beam (`ui/BorderBeam.tsx`)

**What it is.** A beam of light travelling along a container's border, ported from upstream. It uses `offset-path: rect(... round ...)` plus a mask-composite border; where `offset-path` isn't supported, it falls back to a static ember outline.

**Colours.** From `--ember` to `--phosphor`. Duration 6 s when used as an "in progress" signal.

**Where.** Only where something is **targeted or in progress**:

1. The drop zone under a dragged device, on the Groups board and in Arrange mode. This replaces the plain 2 px outline while the device is over the zone.
2. A group panel or cluster while a group action is running, until every member has a final result. It sits around the Groups board zone, the Overview cluster and the group Focus sheet header.
3. The device Focus sheet while one of its commands is pending.

With reduced motion, a static 2 px ember outline is shown instead.

### 20.6 Ripple rings (`ui/RippleRings.tsx`)

The upstream concentric rings, in `--border-strong` and `--ember` at low opacity, used only in **waiting or empty** states:
- behind the Iris on the Setup and Login screens;
- behind the Overview empty state ("No devices yet");
- behind the connection capsule while it says Reconnecting.

There are 6 rings at most. The breathing animation stops when the tab is hidden. With reduced motion the rings are static.

---

## 21. Sliders and slide-to-confirm (Wave 5F, owner request)

Reference: "Slide to Confirm" by Emirhan Albayrak (MIT), https://21st.dev/@emiralbayrak038/components/slide-to-confirm.

What it is: a slide-to-act control for payments and destructive actions, with loading, success and error states; letting go before the end springs back.

Seen in its preview:
- a pill track tinted by purpose (neutral to pay, blue to unlock, red to delete);
- a round thumb with a thick ring and an icon (arrow, unlock, trash);
- a centred label;
- a dashed target circle at the far end.

We emulate its look and behaviour in our system:
- plain CSS with tokens, and Motion for movement;
- no lucide, framer-motion or Tailwind (we use `motion/react`, already installed, and our own `Icon`);
- CSP-safe.

### 21.1 `ui/SlideToConfirm.tsx`

**Structure.** A track 56 px tall with radius `--r-pill`. Inside it:
- a thumb 48 px across, with a 3 px ring in the purpose colour and the icon inside;
- the label, centred in the track's free space;
- the dashed 40 px target circle, 8 px from the right end.

**Purposes.**

| `tone` | Track | Ring and label | Default icon |
|---|---|---|---|
| `neutral` | `--surface-2` | `--ink` | `arrow-right` |
| `unlock` | the phosphor tint | `--phosphor` | `unlock` |
| `danger` | the ember/red tint `--danger-tint` | `--danger` | `trash` |

**Dragging.**
- Pointer and touch both work, with pointer capture.
- A fill that follows the thumb grows behind it, in the tint plus 10 % stronger.
- The label fades with progress, `opacity = 1 − 1.4p`.
- At 70 % progress or more, the target circle turns solid and the thumb snaps to it.

**Releasing.**
- Released at 92 % or more of the travel → confirm.
- Released earlier → spring back with `spring.snappy` and a light overshoot.
- A flick faster than 1.2 px/ms and past 60 % also confirms.

**States after confirming.**
- *Loading:* the thumb sits at the end and the icon becomes a spinner. The label reads e.g. "Deleting…", and the track is inert.
- *Success:* a check icon and the success label, e.g. "Deleted". It resets after 1.5 s if the component is still mounted.
- *Error:* one shake, the error message in the label in `--danger`, then the thumb springs back, ready to retry.

**Keyboard and accessibility.** The control is a single focusable element (`role="button"`). Its `aria-label` is the label text, and `aria-describedby` points to "Slide or press Enter to confirm". Enter or Space confirms after a 400 ms visible "charging" animation, during which the thumb travels; releasing early cancels. Arrow Right/Left nudge the thumb by 20 %, and End confirms. The state changes are announced politely.

**Motion.** Reduced motion: no spring and no overshoot; the thumb jumps to the end or back.

**API.** `<SlideToConfirm label="Slide to delete group" tone="danger" icon? onConfirm={async () => …} successLabel="Deleted" />`. `onConfirm` returns a promise, which drives loading → success or error.

### 21.2 Where it is used

It replaces the primary button of destructive and irreversible confirmations:
- delete group;
- delete device;
- revoke an invitation;
- sign out other sessions;
- reset a user's password;
- remove a user;
- a group action that affects more than 5 devices (§18.3).

The confirmation dialog stays: its text explains what happens, and the slider replaces its confirm button. Cancel stays a plain button.

It is not used for quick everyday actions, such as All on/off or toggles.

### 21.3 Value sliders in the same language

Every value slider shares one look: device brightness and volume (`CapabilityControl` / `AdaptiveSlider`), the group brightness slider (`GroupActions`), and any other `input[type=range]`.
- **Track:** 40 px pill in `--surface-2`, with a tinted fill from the start to the value. The fill colour comes from the device palette for the capability, or ember by default.
- **Thumb:** 32 px, with a 3 px ring and a small icon (sun for brightness, speaker for volume, dot otherwise).
- **Value:** shown inside the track at the right in mono, e.g. "60 %".
- **Ticks:** at min, mid and max, faint.

**Input.** A native `input[type=range]` stays underneath for accessibility and keyboard (or `role="slider"` with full ARIA, if it is custom), so screen readers, arrow keys, Page Up/Down and Home/End keep working.

**Committing a value.** The value is committed on release or pointer up, not on every move. The existing debounced command behaviour stays.

**Motion.** Dragging scales the thumb to 1.06. Reduced motion: no scaling.

---

## 22. Smooth scrolling, the auth scene and Rooms (Wave 7, ADR-0016, ADR-0017)

The owner asked for smooth scrolling and page turning, Apple-style control of many devices, expressive but minimal sign-in and sign-up pages, moments on Overview, and animated backgrounds. Plan: `docs/plans/WAVE7_PLAN.md` §3 and §4. §2 (non-negotiables) applies unchanged.

### 22.1 Who animates what

| Library | Owns |
|---|---|
| Motion | Unchanged: layout, `layoutId`, Stage to Dock, sheets, route changes |
| Anime.js | Unchanged: Objects, Iris, Pulse, `countUp`, `shake` |
| **GSAP** | Only (a) the auth scene and onboarding, (b) the Overview pieces in §22.4 |
| **Lenis** | Page scroll position |
| **Vanta** | The background canvas on signed-out and onboarding screens |

`web/src/lib/gsap/` holds the only GSAP imports: `auth.ts` (core, SplitText, DrawSVG, Flip), `overview.ts` (core, SplitText, ScrollTrigger, Flip) and `useGsap.ts` (dynamic import plus `gsap.context()`, reverted on unmount). Under reduced motion the chunk is never loaded.

**Never hide what is already painted.** These chunks arrive after first paint, so an opacity-0 start would make content flash. Text and form content animate by transform or mask only; decorative shapes may fade. Every entrance ends within 900 ms and a timer forces its end state (as `finishBy` does in `lib/motion.ts`), because background tabs stop animation frames.

### 22.2 Smooth scrolling (Lenis)

**Behaviour.**
- Wheel and trackpad scrolling on the page glides (`lerp: 0.1`). Touch and keyboard scrolling stay native.
- Reduced motion (OS setting or in-app toggle): Lenis is not created at all. The toggle destroys or creates it live.
- Inner scrollers (menus, lists, sheets, command palette, journey strip) scroll natively: `allowNestedScroll: true`.
- While a dialog or sheet is open, the page behind does not scroll.

**One owner: `web/src/lib/scroll.ts`.**

```ts
export function scrollToY(y: number, o?: { smooth?: boolean }): void;
export function scrollToElement(el: Element, o?: { smooth?: boolean; offset?: number }): void;
export function scrollByNow(dx: number, dy: number): void;   // drag auto-scroll
export function lockScroll(): () => void;                    // counted; returns release
export function onScroll(fn: () => void): () => void;        // for ScrollTrigger.update
export function attachLenis(l: LenisLike | null): void;      // only SmoothScroll.tsx calls this
```

With no Lenis attached, each helper makes the native call used today, so tests, reduced motion and a failed chunk behave as before. `components/shell/SmoothScroll.tsx` loads Lenis lazily after first paint and renders nothing. `window.scrollTo` and `window.scrollBy` are used only inside `lib/scroll.ts` (ESLint, from card UI8-01). Do not import `lenis.css`: its `overflow: clip` removes the scrollbar and shifts the layout.

**Page turning.**

| Where | What happens | Owner |
|---|---|---|
| Changing page from the rail | The new page slides in from the direction moved in the rail: a later item from below, an earlier one from above (24 px, 280 ms). Fully opaque throughout | Motion, `RouteTransition.tsx` |
| Device page | "Previous" and "Next" device in the same group, also `[` and `]`; slides sideways (32 px) | Motion |
| Overview, Stage to Dock | No settling: the page stays where the reader stops. `lenis/snap` was tried and left out, because it picks its point from the last wheel step and moved a one-notch scroll the wrong way (CCR-UI8-01-1) | — |
| Rooms (§22.5) | Sideways pages, one per group | Native CSS scroll-snap |

### 22.3 The auth scene: "First light"

The hub is a lantern in the dark. Signing in lights the house.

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

`components/auth/AuthScene.tsx` is one parent route around `/login`, `/signup`, `/join/:token` and `/reset/:token`, so fog and Iris never restart between them. The device outlines are plain unlabelled line drawings, `aria-hidden`; they must not look like real devices (§2.3).

| Moment | What moves | Length |
|---|---|---|
| Arrive | Floor line draws, outlines draw one after another, headline words rise from behind a mask, card slides up 16 px (always visible) | ≤ 900 ms |
| A field is filled in | One outline lights up. Clearing the field dims it | 280 ms |
| Password focused | The Iris closes its lids (exists, Anime.js) | — |
| Submitting | A small light runs along the floor line until the hub answers | loop |
| Success | Every outline lights and the fog brightens. Navigation is delayed no more than 450 ms | ≤ 450 ms |
| Refused | The lights go out; the existing shake and error text | 360 ms |
| Sign in ⇄ Sign up | The card reshapes with Flip; the headline changes | 520 ms |

Restraint: one headline, one card, one accent (ember), no cursor trails, no parallax on the form. Keep today's texts and labels (`Sign in to AIROID`, `Username`, `Password`), real `<form>` elements, `autocomplete` values and focus order.

**The fog: `components/ambient/FogBackdrop.tsx`** (helper modules `components/ambient/fog*.ts`, the only other files that may import `vanta` or `three`).
- Vanta FOG (`vanta/src/vanta.fog.js`), passing `THREE` with only `WebGLRenderer, Scene, Camera, Vector2, Vector3, Color, Mesh, ShaderMaterial, PlaneGeometry`. Set `ColorManagement.enabled = false`.
- Starting values: `baseColor --ink-0`, `midtoneColor #1a2a33`, `highlightColor --ember`, `lowlightColor --phosphor`, `blurFactor 0.55`, `zoom 0.8`, `speed 0.6`, `scale 3`; mouse, touch and gyro controls off. Read colours from the CSS tokens and rebuild on theme change. Daylight needs its own mid-tone.
- A scrim keeps text contrast at §3.5. The form card is at least 86 % opaque.
- Unmount: keep a reference to `renderer`, call `destroy()`, then `renderer.dispose()` and `renderer.forceContextLoss()`.
- **Do not start it** with reduced motion, Calm Field, `prefers-contrast: more`, forced colours, Data Saver, 4 or fewer CPU cores, or no WebGL: the Field shows instead. If the first 60 frames average more than 24 ms, remove it and show the Field.
- While fog runs, the Field's motes stop (`data-field="off"` on `<html>`, read by `AmbientField.tsx`): one moving background at a time.

### 22.4 GSAP on Overview

| Piece | Effect | Replaces |
|---|---|---|
| Greeting | Words rise once per page load (SplitText, `aria: 'auto'`). Motion still fades its parent on scroll, so animate the inner spans only | nothing |
| Status ring, Hub card, Recent activity | Slide up 24 px when first scrolled into view (`ScrollTrigger.batch`), only if below the fold at load | nothing |
| Device cards when changing Category/Group, "Show" or search | Cards glide to their new places (Flip), at most 24 animated | `enterUp` on `.device-card` in `DashboardPage.tsx`: delete it |

`ScrollTrigger` does not pin and does not touch `.hero`, `.stage-wrap` or `.dock-slot`. Overview CLS stays ≤ 0.02.

### 22.5 Rooms: control many devices quickly

A second view of the Overview Stage, at `/?room=<groupId>`, with an "All / Rooms" switch. The interaction idea is a home-control app (one page per room, large tiles); the look stays Lumen Field. Do not copy Apple's visuals or icons.

- One page per device group, in Stage order, plus "Ungrouped" for network admins. Swipe, trackpad, arrow keys or the name pills change page. `scroll-snap-type: x mandatory` on the room strip only.
- **Header:** room name, "3 of 5 on" (real state), and the existing group actions (All on, All off).
- **Tiles:** the device Object, its name and its real state. Tap toggles power through the existing command path. For a device with a writable `brightness` or `volume`, dragging the tile's fill sets it, sending on release. "More" opens the Focus sheet.
- Tiles reuse `PowerToggle`, `AdaptiveSlider` and `useCapabilityCommand`. No new command code. Pending, failed and offline look as elsewhere (§3.4).
- Keyboard: the strip is a labelled region, pills are `role="tab"`, and each tile's fill is a real slider.
