# ADR-0017 — Lenis, GSAP and Vanta

**Status:** Accepted (owner request and decisions D5–D6, 2026-12-28, Wave 7). **Extends** ADR-0010. Detail: `docs/design/AIROID_DESIGN.md` §22 and `docs/plans/WAVE7_PLAN.md` §2–§4 and §6.

## Context

The owner asked for smooth scrolling and page turning (Lenis), expressive but minimal sign-in, sign-up and home-page moments (GSAP), and animated backgrounds (Vanta). ADR-0010 already assigns animation to Motion and Anime.js, with one owner per element.

## Decision

- **D5. GSAP does two jobs only:** the auth scene and onboarding, and the Overview pieces in design §22.4. Motion and Anime.js keep everything they own today; rewriting working animation is risk without benefit.
- **D6. Vanta runs only on signed-out and onboarding screens.** It is a full-screen WebGL shader: behind live device data it costs battery and hurts legibility.
- **Lenis** owns page scroll position, and nothing else.

### Packages (exact pins)

| Package | Version | Licence | Gzip, measured |
|---|---|---|---|
| `lenis` | 1.3.32 | MIT | 6.8 KB (8.5 KB with `lenis/snap`) |
| `gsap` | 3.15.1 | Webflow "no charge" | core 27.1 KB; everything used here 58.9 KB |
| `vanta` | 0.5.24 | MIT | fog with the 9 `three` classes it needs: 135.3 KB |
| `three` | 0.188.0 | MIT | (whole library 192 KB) |
| `@types/three` (dev) | 0.188.0 | MIT | types only |

No `@gsap/react`: `gsap.context()` in one hook is enough. No install scripts (`allowBuilds` stays `esbuild` only).

**GSAP licence.** GSAP is free, commercial use included, but **not open source**: it is under Webflow's standard licence (https://gsap.com/standard-license), which forbids using it in visual animation-builder tools that compete with Webflow. AIROID is not one. Any change to what AIROID is, or to GSAP's terms at an upgrade, means reading the licence again.

### Owner files (ESLint enforces them)

| Library | May be imported only in |
|---|---|
| `gsap` | `web/src/lib/gsap/**` |
| `lenis` | `web/src/components/shell/SmoothScroll.tsx` |
| `vanta`, `three` | `web/src/components/ambient/FogBackdrop.tsx` and its helper modules `web/src/components/ambient/fog*.ts` |

All three libraries load lazily, after first paint, and are never in the entry chunk.

### Budgets (`scripts/bundle-budget.mjs`)

Initial JS ≤ 260 KB gzip and free of `gsap`, `lenis`, `vanta` and `three`; chunks holding `vanta` or `three` ≤ 150 KB together; chunks holding GSAP ≤ 65 KB together; CSS ≤ 45 KB. The script reads each chunk's sourcemap to know what it holds, so the build must keep emitting sourcemaps.

## Measured behaviour that shapes the code

- All three were tested in Chrome under the hub's exact CSP with no violations. The CSP stays unchanged.
- Vanta's `destroy()` leaks its WebGL context. The wrapper must also call `renderer.dispose()` and `renderer.forceContextLoss()`.
- With current `three`, Vanta's colours are wrong unless `ColorManagement.enabled = false`.
- Vanta adds `window.VANTA` and `Number.prototype.clamp`, which is one reason to import it in one place.
- `window.scrollTo` is ignored while Lenis is gliding, so every programmatic scroll goes through `web/src/lib/scroll.ts`.

## Consequences

- Four libraries can now animate. The owner table in design §7 decides which; never two on one element.
- Vanta's last release was September 2022. It is pinned and behind one wrapper, so it can be replaced.
- Reduced motion, Calm Field and weak devices never load or start these libraries (design §22).
- Sign-in, sign-up and Overview must work with every decorative chunk blocked.
