// Lenis (docs/design/AIROID_DESIGN.md 22.2): wheel and trackpad scrolling on the page glides;
// touch and keyboard scrolling stay native. Fetched after first paint, never under reduced motion
// (OS setting or the in-app Motion preference, which Lenis itself cannot see), and only decoration:
// if the chunk does not load, the page scrolls natively. lenis.css is deliberately not imported.
import { useEffect } from 'react';
import { attachLenis } from '../../lib/scroll';
import { useMotionPreference } from '../../lib/themeCore';

export function SmoothScroll() {
  const { reduced } = useMotionPreference();

  useEffect(() => {
    if (reduced) return undefined;
    let live = true;
    let destroy: (() => void) | undefined;
    import('lenis')
      .then(({ default: Lenis }) => {
        if (!live) return;
        const lenis = new Lenis({
          lerp: 0.1,
          autoRaf: true,
          // Menus, lists, sheets, the command palette and the journey strip scroll by themselves.
          allowNestedScroll: true,
          // Read the page height when needed: Lenis's cached one trails a new page by 250 ms or
          // more, and a wheel or a restore in that time would stop short.
          naiveDimensions: true,
          // Decided above, from the app's own preference.
          respectReducedMotion: false,
        });
        attachLenis(lenis);
        destroy = () => lenis.destroy();
      })
      .catch(() => undefined);
    return () => {
      live = false;
      attachLenis(null);
      destroy?.();
    };
  }, [reduced]);

  return null;
}
