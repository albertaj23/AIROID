import { describe, expect, it } from 'vitest';
import type { UiDevice } from '../../src/api/tolerant';
import {
  CAP_GRID,
  CAP_MANY,
  UNGROUPED_ID,
  buildClusters,
  clusterLayout,
  clusterSummary,
  columnsThatFit,
  dockItems,
  dockMode,
  landingSlot,
} from '../../src/components/overview/clusterLayout';
import { STAGE_MAX } from '../../src/components/overview/stageModel';
import { devId, lightDevice, sensorDevice } from '../mocks/factories';

const sizes = (...counts: number[]) => counts.map((count, i) => ({ id: `g${i}`, count }));
const DESKTOP = 1440;
const TABLET = 800;
const PHONE = 390;

function dev(n: number, groupIds: string[], extra: Partial<UiDevice> = {}): UiDevice {
  return { ...lightDevice({ id: devId(n), name: `Dev ${n}`, groupIds }), ...extra } as UiDevice;
}

describe('buildClusters (18.1)', () => {
  const groups = [
    { id: 'gb', name: 'Bedroom' },
    { id: 'ga', name: 'Attic' },
    { id: 'gc', name: 'Empty' },
  ];
  it('[UI3-02] one cluster per group by name, Ungrouped last, empty groups skipped', () => {
    const devices = [dev(3, []), dev(2, ['gb']), dev(1, ['ga']), dev(4, ['gb'])];
    const cs = buildClusters(devices, groups);
    expect(cs.map((c) => c.name)).toEqual(['Attic', 'Bedroom', 'Ungrouped']);
    expect(cs[2]).toMatchObject({ id: UNGROUPED_ID, ungrouped: true });
    expect(cs[1]!.devices.map((d) => d.name)).toEqual(['Dev 2', 'Dev 4']);
    expect(cs[1]!.counts.total).toBe(2);
  });
  it('[UI3-02] no Ungrouped cluster when nobody is loose; a device of an unknown group is loose', () => {
    expect(buildClusters([dev(1, ['ga'])], groups).map((c) => c.id)).toEqual(['ga']);
    expect(buildClusters([dev(1, ['gone'])], groups).map((c) => c.id)).toEqual([UNGROUPED_ID]);
    expect(buildClusters([], groups)).toEqual([]);
  });
});

describe('clusterSummary', () => {
  it('[UI3-02] says "3 on · 1 offline" from the reported power and the status', () => {
    const on = (n: number) =>
      dev(n, [], {
        status: 'online',
        state: { ...lightDevice().state!, reported: { power: true } },
      });
    const off = dev(9, [], {
      status: 'offline',
      state: { ...lightDevice().state!, reported: { power: false } },
    });
    expect(clusterSummary([on(1), on(2), on(3), off])).toBe('3 on · 1 offline');
  });
  it('[UI3-02] devices without power are counted online', () => {
    const s = sensorDevice({ status: 'online' }) as UiDevice;
    const quiet = { ...s, state: { ...s.state!, reported: { temperature: 20 } } } as UiDevice;
    expect(clusterSummary([quiet])).toBe('1 online');
    expect(clusterSummary([])).toBe('');
  });
});

describe('clusterLayout: the compaction table (18.1)', () => {
  it('[UI3-02] one cluster is wide with stage-size Objects at every width', () => {
    for (const w of [DESKTOP, TABLET, PHONE]) {
      const l = clusterLayout(sizes(5), w);
      expect(l).toMatchObject({ mode: 'wide', columns: 1, size: 'stage', maxShown: STAGE_MAX });
    }
    expect(clusterLayout(sizes(5), PHONE).perRow).toBe(2);
    expect(clusterLayout(sizes(5), DESKTOP).perRow).toBe(6);
    expect(clusterLayout([], DESKTOP).mode).toBe('wide');
  });

  it('[UI3-02] 2-3 clusters on desktop: side by side, widths proportional to member count', () => {
    const two = clusterLayout(sizes(1, 3), DESKTOP);
    expect(two).toMatchObject({ mode: 'side', columns: 2, size: 'stage' });
    expect(two.weights).toEqual([1, 3]);
    const three = clusterLayout(sizes(2, 2, 4), 1024);
    expect(three).toMatchObject({ mode: 'side', columns: 3 });
    expect(three.weights).toEqual([2, 2, 4]);
    expect(clusterLayout(sizes(0, 2), DESKTOP).weights).toEqual([1, 2]);
  });

  it('[UI3-02] side by side needs 280 px each: a narrow container falls back to a grid', () => {
    expect(columnsThatFit(280)).toBe(1);
    expect(columnsThatFit(2 * 280 + 16)).toBe(2);
    expect(columnsThatFit(3 * 280 + 2 * 16)).toBe(3);
    expect(columnsThatFit(3 * 280 + 2 * 16 - 1)).toBe(2);
    expect(clusterLayout(sizes(1, 1, 1), DESKTOP, 3 * 280 + 2 * 16).mode).toBe('side');
    const narrow = clusterLayout(sizes(1, 1, 1), DESKTOP, 700);
    expect(narrow).toMatchObject({ mode: 'grid', columns: 2 });
    expect(clusterLayout(sizes(1, 1), DESKTOP, 500)).toMatchObject({ mode: 'grid', columns: 2 });
  });

  it('[UI3-02] 2-3 clusters on tablet: two per row; on phone: stacked', () => {
    expect(clusterLayout(sizes(2, 2, 2), TABLET)).toMatchObject({
      mode: 'grid',
      columns: 2,
      size: 'card',
    });
    expect(clusterLayout(sizes(2, 2), PHONE)).toMatchObject({
      mode: 'stack',
      columns: 1,
      scrollRow: false,
      collapsible: false,
    });
  });

  it('[UI3-02] 4-6 clusters: three columns of card Objects (tablet 2); phone stacks with a sideways row', () => {
    for (const n of [4, 5, 6]) {
      const counts = Array.from({ length: n }, () => 2);
      expect(clusterLayout(sizes(...counts), DESKTOP)).toMatchObject({
        mode: 'grid',
        columns: 3,
        size: 'card',
        maxShown: CAP_GRID,
      });
      expect(clusterLayout(sizes(...counts), TABLET)).toMatchObject({ mode: 'grid', columns: 2 });
      expect(clusterLayout(sizes(...counts), PHONE)).toMatchObject({
        mode: 'stack',
        scrollRow: true,
        collapsible: false,
      });
    }
  });

  it('[UI3-02] 7+ clusters: up to 4 Objects and "+n"; phone shows headers that expand', () => {
    const counts = Array.from({ length: 8 }, () => 5);
    expect(clusterLayout(sizes(...counts), DESKTOP)).toMatchObject({
      mode: 'grid',
      columns: 3,
      maxShown: CAP_MANY,
    });
    expect(clusterLayout(sizes(...counts), TABLET)).toMatchObject({ columns: 2, maxShown: 4 });
    expect(clusterLayout(sizes(...counts), PHONE)).toMatchObject({
      mode: 'stack',
      collapsible: true,
      scrollRow: false,
      maxShown: CAP_MANY,
    });
  });

  it('[UI3-02] the breakpoints are 640 and 1024', () => {
    expect(clusterLayout(sizes(1, 1), 1023).mode).toBe('grid');
    expect(clusterLayout(sizes(1, 1), 1024).mode).toBe('side');
    expect(clusterLayout(sizes(1, 1), 640).mode).toBe('grid');
    expect(clusterLayout(sizes(1, 1), 639).mode).toBe('stack');
  });
});

describe('Dock layout', () => {
  it('[UI3-02] chips fit while label + chips + divider fit; otherwise groups collapse', () => {
    // 72 label + 3 * 48 chips = 216
    expect(dockMode([3], 216)).toBe('full');
    expect(dockMode([3], 215)).toBe('collapsed');
    // second group adds a 17 px divider: 216 + 17 + 72 + 48
    expect(dockMode([3, 1], 216 + 17 + 72 + 48)).toBe('full');
    expect(dockMode([3, 1], 216 + 17 + 72 + 47)).toBe('collapsed');
    expect(dockMode([3, 1], 0)).toBe('full'); // width unknown
    expect(dockMode([], 100)).toBe('full');
  });

  it('[UI3-02] dockItems: every chip when full; group chips (plus the open group) when collapsed', () => {
    const cs = buildClusters([dev(1, ['a']), dev(2, ['a']), dev(3, [])], [{ id: 'a', name: 'A' }]);
    expect(dockItems(cs, 'full', undefined).map((i) => i.key)).toEqual([
      `d:${devId(1)}`,
      `d:${devId(2)}`,
      `d:${devId(3)}`,
    ]);
    expect(dockItems(cs, 'collapsed', undefined).map((i) => i.key)).toEqual([
      'g:a',
      `g:${UNGROUPED_ID}`,
    ]);
    expect(dockItems(cs, 'collapsed', 'a').map((i) => i.key)).toEqual([
      'g:a',
      `d:${devId(1)}`,
      `d:${devId(2)}`,
      `g:${UNGROUPED_ID}`,
    ]);
  });
});

describe('landingSlot (20.1)', () => {
  const d = (id: string, name: string) => ({ id, name });
  const members = [d('b', 'Bed lamp'), d('l', 'Lamp 2'), d('p', 'Porch lamp')];

  it('opens at the alphabetical place of the arriving device', () => {
    expect(landingSlot(members, [d('x', 'Attic fan')])).toEqual({
      index: 0,
      name: 'Attic fan',
      more: 0,
    });
    expect(landingSlot(members, [d('x', 'hall lamp')])?.index).toBe(1);
    expect(landingSlot(members, [d('x', 'Zed')])?.index).toBe(3);
    expect(landingSlot([], [d('x', 'Zed')])?.index).toBe(0);
  });

  it('orders numbers as numbers and breaks a tie of names by id, like the Stage', () => {
    expect(landingSlot(members, [d('x', 'Lamp 10')])?.index).toBe(2);
    expect(landingSlot(members, [d('a', 'Bed lamp')])?.index).toBe(0);
    expect(landingSlot(members, [d('c', 'Bed lamp')])?.index).toBe(1);
  });

  it('stacks several on the first by name, ignoring those already there', () => {
    expect(landingSlot(members, [d('z', 'Zed'), d('b', 'Bed lamp'), d('h', 'Hall')])).toEqual({
      index: 1,
      name: 'Hall',
      more: 1,
    });
  });

  it('has no slot when nothing arrives', () => {
    expect(landingSlot(members, [d('b', 'Bed lamp'), d('p', 'Porch lamp')])).toBeUndefined();
    expect(landingSlot(members, [])).toBeUndefined();
  });
});
