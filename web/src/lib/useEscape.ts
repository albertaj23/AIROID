import { useEffect, useRef } from 'react';

/**
 * Calls `onEscape` when Escape is pressed anywhere while the component is mounted, so a dialog
 * closes even after focus left it (a button that was disabled while a request ran drops focus).
 */
export function useEscape(onEscape: () => void): void {
  const cb = useRef(onEscape);
  useEffect(() => {
    cb.current = onEscape;
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);
}
