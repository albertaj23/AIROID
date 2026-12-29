import { describe, expect, it } from 'vitest';
import type { UiDevice } from '../../src/api/tolerant';
import {
  countDevices,
  greeting,
  orderForStage,
  rovingIndex,
  stageSlice,
  stateCaption,
  summaryText,
} from '../../src/components/overview/stageModel';
import { sampleDevice } from '../../src/components/objects/sampleDevices';

const dev = (id: string, name: string, groupIds: string[] = [], status = 'online') =>
  ({
    id,
    name,
    groupIds,
    status,
    type: 'light',
    capabilities: [],
    state: undefined,
  }) as unknown as UiDevice;

describe('Overview model (UI2-06)', () => {
  it('[UI2-06] orders by group name, then device name; ungrouped last', () => {
    const groups = [
      { id: 'g1', name: 'Kitchen' },
      { id: 'g2', name: 'Bedroom' },
    ];
    const list = [
      dev('1', 'Zed'),
      dev('2', 'Kettle', ['g1']),
      dev('3', 'Lamp', ['g2']),
      dev('4', 'Alpha', ['g1']),
      dev('5', 'Beta'),
    ];
    expect(orderForStage(list, groups).map((d) => d.name)).toEqual([
      'Lamp',
      'Alpha',
      'Kettle',
      'Beta',
      'Zed',
    ]);
    expect(list[0]!.name).toBe('Zed'); // the input is not reordered
  });

  it('[UI2-06] caps the Stage at 8 and counts the rest', () => {
    const many = Array.from({ length: 11 }, (_, i) => i);
    expect(stageSlice(many)).toEqual({ shown: many.slice(0, 8), more: 3 });
    expect(stageSlice([1, 2])).toEqual({ shown: [1, 2], more: 0 });
  });

  it('[UI2-06] summary text uses real counts and names only what exists', () => {
    const ds = [dev('1', 'a'), dev('2', 'b', [], 'offline'), dev('3', 'c', [], 'online')];
    expect(summaryText(countDevices(ds))).toBe('3 devices · 2 online · 1 offline');
    expect(summaryText(countDevices([dev('1', 'a')]))).toBe('1 device · 1 online');
    expect(summaryText(countDevices([dev('1', 'a', [], 'unknown')]))).toBe(
      '1 device · 0 online · 1 unknown',
    );
    expect(summaryText(countDevices([]))).toBe('No devices yet');
  });

  it('[UI2-06] greets by local hour', () => {
    expect([2, 8, 14, 20].map(greeting)).toEqual([
      'Good night',
      'Good morning',
      'Good afternoon',
      'Good evening',
    ]);
  });

  it('[UI2-06] state caption reads reported values only', () => {
    const on = sampleDevice('light', 'a', { power: true, brightness: 60 });
    expect(stateCaption(on)).toBe('On · 60 %');
    const dark = sampleDevice('light', 'b', { power: false, brightness: 60 });
    expect(stateCaption(dark)).toBe('Off');
    expect(stateCaption(sampleDevice('light', 'c', { power: true }, 'offline'))).toBe('Offline');
    expect(stateCaption(sampleDevice('light', 'd', {}, 'unknown'))).toBe('Unknown');
  });

  it('[UI2-06] arrow keys wrap around the Dock chips', () => {
    expect(rovingIndex(0, 'ArrowRight', 3)).toBe(1);
    expect(rovingIndex(2, 'ArrowRight', 3)).toBe(0);
    expect(rovingIndex(0, 'ArrowLeft', 3)).toBe(2);
    expect(rovingIndex(1, 'End', 3)).toBe(2);
    expect(rovingIndex(2, 'Home', 3)).toBe(0);
    expect(rovingIndex(1, 'a', 3)).toBeUndefined();
    expect(rovingIndex(0, 'ArrowRight', 0)).toBeUndefined();
  });
});
