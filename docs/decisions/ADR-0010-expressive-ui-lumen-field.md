# ADR-0010 — Expressive UI: the "Lumen Field" design system (UI-002)

**Status:** Accepted (owner request, 2026-12-25). **Supersedes in part:** ADR-0009.

## Context

UI-001 restyled the dashboard within ADR-0009, which deliberately kept the UI restrained: system fonts, no Motion or ECharts, no decorative backgrounds. The owner has now asked for a distinctive, polished, animated product: a background that is never empty (particles), an AIROID logo that responds to the user and resizes, devices drawn as animated objects instead of named tiles, a scroll-driven minimised/maximised view of the controlled system, motion.dev and Anime.js for animation, and Apache ECharts for visualising results. The detailed design is in `docs/design/AIROID_DESIGN.md`.

## Decision

Replaced from ADR-0009:
- **Motion** (`motion`, v15, MIT) is adopted for React enter/exit, layout and shared-element transitions, scroll-linked values, springs and gestures. Anime.js v4 stays for SVG internals and sequences. One animation owner per element.
- **Apache ECharts** (`echarts` v6, Apache-2.0) is adopted, tree-shaken and loaded in its own lazy chunk, themed from CSS variables.
- **Bundled variable fonts** are adopted (`@fontsource-variable/unbounded`, `instrument-sans`, `jetbrains-mono`, OFL-1.1), served from the hub. Still no remote fonts.
- **Decorative backgrounds** are adopted: the "Field" (aurora pools, a canvas of drifting motes, film grain) on every screen, with low contrast behind content and none behind body text.
- **Palette:** Ink, Ember (actions) and Phosphor (live/confirmed), with semantic Saffron/Rose/Sky/Fog. This replaces UI-001's palette. Still no purple, and no blue-to-purple gradients.
- **Brand:** the product name shown to users is **AIROID**, with the Iris logo.

Kept from ADR-0009 and the earlier ADRs, unchanged:
- Plain CSS: no Tailwind, no CSS-in-JS runtime, no component framework (shadcn, Radix, MUI and the like) and no icon package.
- **Data honesty:** charts and data motion use real hub data only, labelled with what they cover. A durable telemetry history needs a backend contract first.
- Offline (no external requests), CSP (`style-src 'self'`: styles only via CSSOM, no inline `<style>`/`style=""`), contracts, realtime merge rules, auth and roles.
- Accessibility: text labels for every state, WCAG AA contrast (automated), keyboard and screen-reader support, and `prefers-reduced-motion` respected, now with an in-app Motion preference and a "Calm Field" switch.
- Only the coordinator changes manifests and lockfiles.

## Consequences

- Bundle grows. Mitigations: route-level code splitting, a lazy charts chunk, `LazyMotion`, Latin font subsets, and an enforced bundle budget script (`scripts/bundle-budget.mjs`, gate G3): initial JS ≤ 260 KB gzip, charts chunk ≤ 230 KB gzip.
- The Field costs CPU. It is limited to 140 motes and ~30 fps, pauses when hidden, and is static under reduced motion or Calm Field.
- `docs/FRONTEND_ARCHITECTURE.md` remains the reference for the client structure, data rules and screen map. Its visual-direction, typography and dependency sections are superseded by `docs/design/AIROID_DESIGN.md`.
- UI-001's unmerged neutral-theme work is superseded and not merged.
