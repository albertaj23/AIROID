import { describe, expect, it } from 'vitest';
import {
  MAX_SCROLL_STEP,
  defaultMessages,
  edgeStep,
  stepZone,
  travelled,
  zoneAt,
} from '../../src/components/dnd/logic';

const box = (left: number, top: number, w = 100, h = 100) => ({
  left,
  top,
  right: left + w,
  bottom: top + h,
});

describe('dnd logic (19.1-19.3)', () => {
  it('finds the zone under a point; the later zone wins an overlap; empty boxes never match', () => {
    const zones = [
      { id: 'a', box: box(0, 0) },
      { id: 'b', box: box(50, 0) },
      { id: 'empty', box: box(0, 0, 0, 0) },
    ];
    expect(zoneAt({ x: 10, y: 10 }, zones)).toBe('a');
    expect(zoneAt({ x: 75, y: 10 }, zones)).toBe('b');
    expect(zoneAt({ x: 500, y: 10 }, zones)).toBeNull();
    expect(zoneAt({ x: 0, y: 0 }, [zones[2]!])).toBeNull();
  });

  it('cycles zones in order and wraps both ways', () => {
    const order = ['a', 'b', 'c'];
    expect(stepZone(order, 'a', 1)).toBe('b');
    expect(stepZone(order, 'c', 1)).toBe('a');
    expect(stepZone(order, 'a', -1)).toBe('c');
    expect(stepZone(order, null, 1)).toBe('a');
    expect(stepZone(order, 'gone', -1)).toBe('c');
    expect(stepZone([], 'a', 1)).toBeNull();
  });

  it('scrolls only near an edge, faster the deeper', () => {
    expect(edgeStep(300, 0, 600)).toBe(0);
    expect(edgeStep(0, 0, 600)).toBe(-MAX_SCROLL_STEP);
    expect(edgeStep(600, 0, 600)).toBe(MAX_SCROLL_STEP);
    expect(edgeStep(580, 0, 600)).toBeLessThan(MAX_SCROLL_STEP);
    expect(edgeStep(580, 0, 600)).toBeGreaterThan(0);
    expect(edgeStep(5, 0, 0)).toBe(0);
    expect(travelled({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });

  it('words the announcements of 19.3', () => {
    expect(defaultMessages.pickedUp('Hall light', 'Kitchen', 1)).toBe(
      'Picked up Hall light. In Kitchen. Use arrow keys to choose a group, Space to drop, Escape to cancel.',
    );
    expect(defaultMessages.over('Living room', 4)).toBe('Over Living room, 4 devices');
    expect(defaultMessages.over('Office', 1)).toBe('Over Office, 1 device');
    expect(defaultMessages.over('New group', undefined)).toBe('Over New group');
    expect(defaultMessages.dropped('Hall light', 'Living room')).toBe(
      'Moved Hall light to Living room. Undo available.',
    );
    expect(defaultMessages.cancelled('Hall light', 'Kitchen', 1)).toBe(
      'Cancelled. Hall light stays in Kitchen.',
    );
    expect(defaultMessages.cancelled('3 devices', 'Kitchen', 3)).toBe(
      'Cancelled. 3 devices stay in Kitchen.',
    );
  });
});
