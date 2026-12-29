import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

// findBy*/waitFor default to 1 s. The gate runs every package's tests in parallel, sometimes next
// to Gradle builds, and a component that renders in 50 ms on a quiet machine can miss 1 s there.
// A longer ceiling costs nothing when the element appears early.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
});

// UI-001: UI suites run with prefers-reduced-motion, so Anime.js helpers jump to their final state
// (jsdom has no real animation frames). The animated paths are covered by tests/unit/motion.test.ts,
// which installs its own matchMedia.
const realMatchMedia = window.matchMedia?.bind(window);
beforeEach(() => {
  window.matchMedia = (query: string) => {
    const base = realMatchMedia ? realMatchMedia(query) : undefined;
    const matches = query.includes('prefers-reduced-motion: reduce')
      ? true
      : (base?.matches ?? false);
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
});
