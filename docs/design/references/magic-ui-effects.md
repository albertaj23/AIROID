# Reference sources for Wave 5E effects (Magic UI, MIT)

These are the upstream React/Tailwind/shadcn versions the owner pointed to, kept only as references. **Do not copy them in as-is.** AIROID has no Tailwind or shadcn, and runs under a strict CSP (ADR-0006). Port each one to plain CSS using our tokens, with Motion where motion is needed; see `AIROID_DESIGN.md` §20. Upstream: Magic UI by Dillion Verma (MIT), https://magicui.design, mirrored on 21st.dev.

## Interactive Hover Button (https://21st.dev/@dillionverma/components/interactive-hover-button)

```tsx
import React from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface InteractiveHoverButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  text?: string;
}

const InteractiveHoverButton = React.forwardRef<
  HTMLButtonElement,
  InteractiveHoverButtonProps
>(({ text = "Button", className, ...props }, ref) => {
  return (
    <button
      ref={ref}
      className={cn(
        "group relative w-32 cursor-pointer overflow-hidden rounded-full border bg-background p-2 text-center font-semibold",
        className,
      )}
      {...props}
    >
      <span className="inline-block translate-x-1 transition-all duration-300 group-hover:translate-x-12 group-hover:opacity-0">
        {text}
      </span>
      <div className="absolute top-0 z-10 flex h-full w-full translate-x-12 items-center justify-center gap-2 text-primary-foreground opacity-0 transition-all duration-300 group-hover:-translate-x-1 group-hover:opacity-100">
        <span>{text}</span>
        <ArrowRight />
      </div>
      <div className="absolute left-[20%] top-[40%] h-2 w-2 scale-[1] rounded-lg bg-primary transition-all duration-300 group-hover:left-[0%] group-hover:top-[0%] group-hover:h-full group-hover:w-full group-hover:scale-[1.8] group-hover:bg-primary"></div>
    </button>
  );
});
```

## Border Beam (https://21st.dev/@dillionverma/components/border-beam)

```tsx
export const BorderBeam = ({
  className, size = 200, duration = 15, anchor = 90, borderWidth = 1.5,
  colorFrom = "#ffaa40", colorTo = "#9c40ff", delay = 0,
}: BorderBeamProps) => (
  <div
    style={{ "--size": size, "--duration": duration, "--anchor": anchor,
      "--border-width": borderWidth, "--color-from": colorFrom, "--color-to": colorTo,
      "--delay": `-${delay}s` } as React.CSSProperties}
    className={cn(
      "pointer-events-none absolute inset-0 rounded-[inherit] [border:calc(var(--border-width)*1px)_solid_transparent]",
      // mask styles
      "![mask-clip:padding-box,border-box] ![mask-composite:intersect] [mask:linear-gradient(transparent,transparent),linear-gradient(white,white)]",
      // pseudo styles
      "after:absolute after:aspect-square after:w-[calc(var(--size)*1px)] after:animate-border-beam after:[animation-delay:var(--delay)] after:[background:linear-gradient(to_left,var(--color-from),var(--color-to),transparent)] after:[offset-anchor:calc(var(--anchor)*1%)_50%] after:[offset-path:rect(0_auto_auto_0_round_calc(var(--size)*1px))]",
      className)}
  />
);
// tailwind keyframes: "border-beam": { "100%": { "offset-distance": "100%" } }
//                     animation "border-beam calc(var(--duration)*1s) infinite linear"
```

## Ripple Button (click ripple; pasted by the owner)

**Behaviour:** on click, add a span at the pointer. The span is sized to `max(width, height)`, centred on the click point, starts at scale 0 and opacity 1, and animates to `scale(2)` / opacity 0 over about 600 ms. It is removed when the animation ends. Keyframes:

```css
@keyframes rippling {
  0% { opacity: 1; }
  100% { transform: scale(2); opacity: 0; }
}
```

## Ripple (background rings; https://21st.dev/@dillionverma/library/magic-ui?preview=%2F%40dillionverma%2Fcomponents%2Fripple)

Concentric circles centred on a point. A typical setup is about 8 rings:
- the first is about 210 px across, and each next one is about 70 px wider;
- opacity starts around 0.24 and falls by about 0.03 per ring;
- each has a thin border and a faint fill.

All rings breathe together with `scale(1) → scale(0.9) → scale(1)`, over about 2 s, staggered by about 0.06 s per ring. The whole effect is masked by a radial gradient so it fades out towards its edges.

## Warp Background (pasted by the owner)

A 3D perspective "tunnel" made of four grid planes: top, bottom, left and right. Each plane is rotated 90° about the edge it sits on, inside a `perspective` container that uses `container-type: size`. Each plane draws a grid of lines spaced `beamSize`% apart, in `gridColor`.

On every plane, `beamsPerSide` beams travel the length of the plane:
- a beam is a narrow vertical gradient bar, `beamSize`% wide;
- it starts at `y: 100cqmax` and ends at `y: -100%`, repeating linearly over `beamDuration` seconds;
- each beam has its own random delay.

The content sits on top. Upstream uses random hues for the beams; AIROID uses token colours instead.
