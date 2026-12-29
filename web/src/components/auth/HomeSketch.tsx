// The room below the headline: a floor lamp, a speaker on a side table, a wall dial and a socket,
// drawn as plain unlabelled line art. It is illustration, never data (docs/design 2.3): it is
// hidden from assistive technology and lights up only with what the person types here.
import { useId } from 'react';

interface Shape {
  /** Lines: drawn faintly all the time, traced on arrival, ember when lit. */
  lines: React.ReactNode;
  /** Light, only while lit. */
  glow: React.ReactNode;
}

/** Ticks around the dial, over three quarters of a turn. */
const TICKS = Array.from({ length: 13 }, (_, i) => {
  const a = ((135 + i * 22.5) * Math.PI) / 180;
  const at = (r: number) =>
    `${(318 + r * Math.cos(a)).toFixed(1)} ${(76 + r * Math.sin(a)).toFixed(1)}`;
  return `M${at(26)}L${at(30)}`;
}).join('');

function shapes(id: string): Shape[] {
  return [
    {
      // Arc floor lamp.
      lines: (
        <>
          <path d="M38 186c0-9 46-9 46 0Z" />
          <path d="M61 179V72c0-52 70-58 82-14" />
          <path d="M117 82c0-34 52-34 52 0Z" />
          <path d="M134 82a9 9 0 0 0 18 0" />
        </>
      ),
      glow: (
        <>
          <path d="M122 83 92 186h102l-30-103Z" fill={`url(#${id}-cone)`} />
          <ellipse cx="143" cy="187" rx="56" ry="5" fill={`url(#${id}-pool)`} />
        </>
      ),
    },
    {
      // Speaker on a side table.
      lines: (
        <>
          <path d="M184 142h88" />
          <path d="m194 142-7 44m75-44 7 44M192 164h72" />
          <path d="M206 142V96c0-9 44-9 44 0v46" />
          <ellipse cx="228" cy="96" rx="22" ry="6.5" />
          <circle cx="228" cy="123" r="12" />
          <circle cx="228" cy="123" r="4" />
        </>
      ),
      glow: (
        <>
          <circle cx="228" cy="119" r="46" fill={`url(#${id}-pool)`} />
          <path className="sketch__spark" d="M258 108q7 12 0 24m8-32q13 20 0 40" />
        </>
      ),
    },
    {
      // Wall dial.
      lines: (
        <>
          <circle cx="318" cy="76" r="36" />
          <circle cx="318" cy="76" r="19" />
          <path d={TICKS} />
          <path d="m318 76 10-11" />
        </>
      ),
      glow: (
        <>
          <circle cx="318" cy="76" r="62" fill={`url(#${id}-pool)`} />
          <path className="sketch__spark" d="M300.3 93.700a25 25 0 1 1 42.8-20.6" />
        </>
      ),
    },
    {
      // Wall socket, one outlet free, a plug in the other and its cable running to the floor.
      lines: (
        <>
          <rect x="371" y="106" width="36" height="52" rx="10" />
          <path d="M383 115v8m12-8v8" />
          <path d="M378 134h22v9a11 11 0 0 1-22 0Z" />
          <path d="M389 154c0 20 13 32.500 38 32.500" />
        </>
      ),
      glow: (
        <>
          <circle cx="389" cy="135" r="42" fill={`url(#${id}-pool)`} />
          <circle className="sketch__dot" cx="389" cy="143" r="2.8" />
        </>
      ),
    },
  ];
}

export const SKETCH_ITEMS = 4;

export function HomeSketch({ lit }: { lit: number }) {
  const id = `sketch-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg className="sketch" viewBox="0 0 440 196" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-cone`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="sketch__stop" stopOpacity="0.42" />
          <stop offset="1" className="sketch__stop" stopOpacity="0.02" />
        </linearGradient>
        <radialGradient id={`${id}-pool`}>
          <stop offset="0" className="sketch__stop" stopOpacity="0.28" />
          <stop offset="1" className="sketch__stop" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={`${id}-floor`}
          x1="0"
          y1="0"
          x2="440"
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" className="sketch__stop" stopOpacity="0" />
          <stop offset="0.18" className="sketch__stop" />
          <stop offset="0.82" className="sketch__stop-b" />
          <stop offset="1" className="sketch__stop-b" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* First in the document, so the floor is the first line the arrival traces. */}
      <g className="sketch__trace" data-trace="">
        <path d="M0 186.5h440" />
      </g>
      {shapes(id).map((shape, i) => (
        <g key={i} className="sketch__item" data-on={i < lit}>
          <g className="sketch__glow">{shape.glow}</g>
          <g className="sketch__line">{shape.lines}</g>
          <g className="sketch__trace" data-trace="">
            {shape.lines}
          </g>
        </g>
      ))}
      <path className="sketch__floor" d="M0 186.5h440" stroke={`url(#${id}-floor)`} />
      <rect className="sketch__runner" x="0" y="185" width="56" height="3" rx="1.5" />
    </svg>
  );
}
