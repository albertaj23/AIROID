// The selection model shared by the Groups board, the explorer and Arrange mode.
import { describe, expect, it, vi } from 'vitest';
import { createSelection } from '../../src/app/deviceSelection';

const order = ['a', 'b', 'c', 'd'];
const marked = (s: ReturnType<typeof createSelection>) => [...s.getSnapshot().selected].sort();

describe('createSelection', () => {
  it('toggles one and extends a range from the last one picked', () => {
    const s = createSelection();
    s.select('b', false, order);
    s.select('d', true, order);
    expect(marked(s)).toEqual(['b', 'c', 'd']);
    s.select('c', false, order);
    expect(marked(s)).toEqual(['b', 'd']);
  });

  it('treats a range without an anchor as a toggle', () => {
    const s = createSelection();
    s.select('c', true, order);
    expect(marked(s)).toEqual(['c']);
  });

  it('extendTo selects exactly the span from the anchor, growing and shrinking', () => {
    const s = createSelection();
    s.replace(['b']);
    s.extendTo('d', order);
    expect(marked(s)).toEqual(['b', 'c', 'd']);
    s.extendTo('a', order);
    expect(marked(s)).toEqual(['a', 'b']);
  });

  it('removes, clears and renames, telling listeners only about changes', () => {
    const s = createSelection();
    const heard = vi.fn();
    s.subscribe(heard);
    s.clear();
    s.remove(['a']);
    s.rename(undefined);
    expect(heard).not.toHaveBeenCalled();
    s.replace(['a', 'b']);
    s.remove(['a']);
    expect(marked(s)).toEqual(['b']);
    s.rename('b');
    expect(s.getSnapshot().renaming).toBe('b');
    s.clear();
    expect(marked(s)).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(4);
  });
});
