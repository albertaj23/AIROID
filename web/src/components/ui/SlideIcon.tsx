// The few glyphs the sliders need on top of components/icons (same 24x24 stroke style).
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../icons';

const EXTRA = {
  unlock: (
    <>
      <rect x="4" y="11" width="16" height="10" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 7.7-1.5" />
    </>
  ),
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
  speaker: <path d="M4 9h4l5-4v14l-5-4H4zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" />,
} satisfies Record<string, ReactNode>;

export type SlideIconName = IconName | keyof typeof EXTRA;

export function SlideIcon({ name }: { name: SlideIconName }) {
  if (!(name in EXTRA)) return <Icon name={name as IconName} />;
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {EXTRA[name as keyof typeof EXTRA]}
    </svg>
  );
}
