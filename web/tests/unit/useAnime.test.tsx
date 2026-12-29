import { render } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';

const scopes: { root: unknown; revert: ReturnType<typeof vi.fn> }[] = [];
vi.mock('animejs', () => ({
  createScope: ({ root }: { root: unknown }) => {
    const scope = { root, revert: vi.fn(), execute: <R,>(fn: () => R) => fn() };
    scopes.push(scope);
    return scope;
  },
}));

const { useAnime } = await import('../../src/lib/useAnime');

function Probe({ ready, onRun }: { ready: boolean; onRun: (r: unknown) => void }) {
  const { ref, run } = useAnime<HTMLDivElement>();
  useEffect(() => {
    onRun(run((root) => root.id));
  }, [ready, run, onRun]);
  // Like a page: a loading branch without the ref first, the real content later.
  return ready ? <div id="loaded" ref={ref} /> : <p>Loading…</p>;
}

describe('useAnime (UI-001)', () => {
  it('[UI-001] creates the scope only once the ref is attached, and reverts it on unmount', () => {
    scopes.length = 0;
    const results: unknown[] = [];
    const onRun = (r: unknown) => results.push(r);
    const view = render(<Probe ready={false} onRun={onRun} />);
    expect(results).toEqual([undefined]); // nothing to animate yet, no scope
    expect(scopes).toHaveLength(0);

    view.rerender(<Probe ready onRun={onRun} />);
    expect(results).toEqual([undefined, 'loaded']);
    expect(scopes).toHaveLength(1);
    expect((scopes[0]!.root as HTMLElement).id).toBe('loaded');

    view.unmount();
    expect(scopes[0]!.revert).toHaveBeenCalledTimes(1);
  });
});
