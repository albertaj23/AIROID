# ADR-0009 — Frontend design system and dependency boundaries

**Status:** Accepted (UI-001, 2026-12-24). **Superseded in part by ADR-0010** (2026-12-25): Motion, ECharts, bundled fonts, decorative backgrounds and the palette are now governed by `docs/design/AIROID_DESIGN.md`. The data-honesty, offline, plain-CSS and no-component-framework rules below still apply.

## Context

The existing web client already provides the authenticated device dashboard, device controls and management, groups, events, phone connection, accounts, administration, realtime synchronization, local theme support, and offline verification. UI-001 restyles these screens. It must preserve the contract-driven client and work when the hub has no internet connection. Wave 0's dependency freeze also makes dependency and lockfile changes coordinator-owned.

## Decision

- Keep React 19, TypeScript, Vite, React Router, TanStack Query, the existing Zod contracts, API services, realtime client, and version-aware store.
- Use semantic CSS custom properties and AIROID-owned inline SVG components. Continue to use the existing Anime.js v4 helpers for brief, reduced-motion-aware effects.
- Keep the web package on plain CSS. Do not introduce Tailwind or a utility CSS build step.
- Do not add a component primitive framework or icon, animation, chart, table, or form package under UI-001. In particular, the project does not adopt shadcn/ui, Radix, Base UI, Lucide, Motion, Apache ECharts, TanStack Table, or React Hook Form.
- Charts require a real contract-backed history or simulator-backed series. Current-state values and event records are represented with semantic UI; the client must not invent history or telemetry.
- All assets and fonts are local or system-provided. UI runtime makes no external network requests.
- Future package requests use a CCR and include the screen need, compatibility evidence, offline impact, bundle impact, and proposed ownership. Only the coordinator changes manifests and lockfiles.
- `docs/FRONTEND_ARCHITECTURE.md` is the implementation reference. `docs/plans/FRONTEND_OVERHAUL.md` retains the UI-001 migration map and provenance for adapted PlaySync patterns.

## Consequences

The current design system needs no new package and preserves the existing offline and build gates. Components remain native and tailored to the current API. A future API-backed visualization or justified form/table workflow can be proposed independently without implying new backend capabilities in this UI task.
