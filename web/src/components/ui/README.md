# components/ui

Follows the shadcn `components/ui` convention: small, reusable, documented primitives live here and
feature code imports them. Future shadcn-style components would land in this folder too.

These are ports (plain CSS with `styles/tokens.css`, no Tailwind, no new packages) of the Magic UI
effects in `docs/design/references/magic-ui-effects.md`. Behaviour: `AIROID_DESIGN.md` §20.

| File                                                     | Use                                                                                                                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NavButton.tsx`                                          | A control whose job is to go somewhere (`to`) or a button with the same look.                                                                        |
| `RippleLink.tsx`, `ripple.ts`                            | Text links, and the click ripple for CSS-styled buttons.                                                                                             |
| `BorderBeam.tsx`                                         | "Targeted" or "in progress" border of a container (`.beam-host`).                                                                                    |
| `RippleRings.tsx`                                        | Waiting and empty states only.                                                                                                                       |
| `WarpBurst.tsx`, `useWarpBurst.ts`, `WarpBackground.tsx` | Short burst on page load and fresh activity.                                                                                                         |
| `PowerToggle.tsx`                                        | The round per-device power switch (`PowerToggle` sends commands; `PowerSwitch` is the bare look). `PowerToggleGallery.tsx` is its `/design` section. |

AIROID's own (design §21, not ports):

| File                                                  | Use                                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SlideToConfirm.tsx`, `slideMath.ts`, `SlideIcon.tsx` | The confirm control of destructive and irreversible dialogs. `onConfirm` returns a promise (loading, then success or error). Not for everyday actions. |
