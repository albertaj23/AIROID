# AIROID widgets

AIROID-owned implementations of four interactions from the UI-001 plan
(`docs/plans/FRONTEND_OVERHAUL.md`). They were **written from scratch for Nexus**.

**Licence decision (coordinator decision 1, 2026-12-24).** PlaySync's Watermelon components were
not reused: PlaySync's own `web/src/components/watermelon/README.md` records that neither the
Watermelon site nor its registry publishes licence text. **No Watermelon code was copied or
adapted.** We looked only at what the widgets do, and none of these files depends on `motion` or
`lucide-react`. Styling is plain CSS in `web/src/styles.css`, motion uses Anime.js through
`web/src/lib/motion.ts`, and the icons are inline SVG from `web/src/components/icons.tsx`.

| Widget          | File                                  | Used in                                       | Notes                                                                                                                                                    |
| --------------- | ------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command search  | `CommandPalette.tsx`, `commands.ts`   | shell (`Layout.tsx`): Search button, Ctrl/⌘ K | modal combobox + listbox; arrows/Home/End/Enter/Escape; focus returns to the opener; only real pages, devices, theme and sign-out                        |
| Adaptive slider | `AdaptiveSlider.tsx`, `sliderMath.ts` | `CapabilityControl.tsx` numeric controls      | native `<input type="range">` underneath (bounds, step, keyboard unchanged); painted pill, ticks, thumb and value (design §21.3); also the group sliders |
| Feature tour    | `FeatureTour.tsx`                     | `DashboardPage.tsx`                           | in-page card, never an overlay; outlines one element per step; Escape ends; remembered in `localStorage` (`nexus-tour-dashboard`)                        |
| Copy confirm    | `CopyButton.tsx`                      | `ConnectPage.tsx` (hub address)               | `navigator.clipboard`; polite status "Copied…" or a plain failure message                                                                                |

## Adapted from PlaySync (owner's repository, coordinator decision 2)

| AIROID file                                               | PlaySync source                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------- |
| `web/src/styles.css` (tokens, light/dark, reduced motion) | `web/src/index.css`                                                     |
| `web/src/lib/theme.tsx`, `web/src/lib/themeCore.ts`       | `web/src/lib/theme.tsx`                                                 |
| `web/src/lib/motion.ts`                                   | `web/src/lib/motion.ts` (`heroText`, `morphDots`, `unfold` not ported)  |
| `web/src/lib/useAnime.ts`                                 | `web/src/lib/useAnime.ts`                                               |
| `web/src/components/shell/*`                              | `web/src/components/shell/*` (Sidebar, TabBar + MoreSheet, TopBar, nav) |
| copy tone of loading/empty states                         | `docs/ui-voice.md`                                                      |

## shadcn/ui (MIT) — considered, no code adapted

The owner suggested https://ui.shadcn.com/ (MIT) as a reuse source after these widgets were
written. Its command (cmdk-style), dialog, slider, toast, tabs and card patterns were checked
against ours: the palette already follows the same combobox + listbox + `aria-activedescendant`
structure, and the dialogs/slider use native elements. **No shadcn code was copied, and no Radix,
cmdk or other package was added** (bundle cost: none). If a later change adapts a shadcn
component, record its source URL and "MIT" in this table:

| AIROID file | shadcn source | Licence |
| ----------- | ------------- | ------- |
| (none yet)  |               |         |
