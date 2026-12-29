// Clusters for the Overview Stage and Dock (docs/design/AIROID_DESIGN.md 18.1, ADR-0011): one
// cluster per group, "Ungrouped" last and only when it has devices. The layout decision is a pure
// function of the cluster sizes and the viewport width, recomputed on resize and group changes.
import type { UiDevice } from '../../api/tolerant';
import { STAGE_MAX, countDevices, type Counts, type StageGroup } from './stageModel';

/** Id of the cluster that holds the devices without a group. */
export const UNGROUPED_ID = '_none';

export interface Cluster {
  /** The group id, or `UNGROUPED_ID`. */
  id: string;
  name: string;
  description?: string;
  ungrouped: boolean;
  devices: UiDevice[];
  counts: Counts;
}

export interface ClusterGroup extends StageGroup {
  description?: string;
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** The order of the Objects inside a cluster: by name, the id breaking ties. */
const byName = (a: Named, b: Named) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id);

type Named = Pick<UiDevice, 'id' | 'name'>;

/**
 * Groups by name, each with its members by name; "Ungrouped" last. Groups without members are not
 * drawn (nothing stands on their floor). A device whose group is unknown counts as ungrouped.
 */
export function groupCluster(devices: readonly UiDevice[], g: ClusterGroup): Cluster {
  const members = devices.filter((d) => d.groupIds.includes(g.id)).sort(byName);
  return {
    id: g.id,
    name: g.name,
    ...(g.description ? { description: g.description } : {}),
    ungrouped: false,
    devices: members,
    counts: countDevices(members),
  };
}

export function buildClusters(
  devices: readonly UiDevice[],
  groups: readonly ClusterGroup[],
  /** Arrange mode: empty groups and an empty "Ungrouped" are drawn too, as places to drop. */
  { keepEmpty = false }: { keepEmpty?: boolean } = {},
): Cluster[] {
  const known = new Set(groups.map((g) => g.id));
  const out: Cluster[] = [];
  for (const g of [...groups].sort((a, b) => collator.compare(a.name, b.name))) {
    const cluster = groupCluster(devices, g);
    if (keepEmpty || cluster.devices.length > 0) out.push(cluster);
  }
  const loose = devices.filter((d) => !d.groupIds.some((id) => known.has(id))).sort(byName);
  if (keepEmpty || loose.length > 0) {
    out.push({
      id: UNGROUPED_ID,
      name: 'Ungrouped',
      ungrouped: true,
      devices: loose,
      counts: countDevices(loose),
    });
  }
  return out;
}

export interface LandingSlot {
  /** Where the slot opens: the number of members that stand before it. */
  index: number;
  /** The first arriving device by name: the slot carries its name. */
  name: string;
  /** Further devices arriving with it ("+n"). */
  more: number;
}

/**
 * The landing-spot preview (20.1): where the dragged devices will stand among a cluster's members.
 * Devices that are members already do not move; with nothing arriving there is no slot.
 */
export function landingSlot(
  members: readonly Named[],
  dragged: readonly Named[],
): LandingSlot | undefined {
  const here = new Set(members.map((d) => d.id));
  const [first, ...rest] = dragged.filter((d) => !here.has(d.id)).sort(byName);
  if (!first) return undefined;
  return {
    index: members.filter((d) => byName(d, first) < 0).length,
    name: first.name,
    more: rest.length,
  };
}

/** "3 on · 1 offline": devices that report power count as on/off; the rest are only online or not. */
export function clusterSummary(devices: readonly UiDevice[]): string {
  // Empty: the count ("0 devices") already says it.
  if (devices.length === 0) return '';
  const c = countDevices(devices);
  const powered = devices.filter((d) => typeof d.state?.reported.power === 'boolean');
  const parts: string[] = [];
  if (powered.length > 0) {
    parts.push(`${powered.filter((d) => d.state?.reported.power === true).length} on`);
  } else {
    parts.push(`${c.online} online`);
  }
  if (c.offline > 0) parts.push(`${c.offline} offline`);
  if (c.unknown > 0) parts.push(`${c.unknown} unknown`);
  return parts.join(' · ');
}

export const memberCountText = (n: number) => `${n} device${n === 1 ? '' : 's'}`;

// ---- the compaction table (18.1) ----

export const DESKTOP_MIN = 1024;
export const TABLET_MIN = 640;
/** Narrowest a side-by-side cluster may be. */
export const CLUSTER_MIN_PX = 280;
/** Space between clusters (matches `--s-4`). */
export const CLUSTER_GAP_PX = 16;
/** Never more than this many Objects in a row of one cluster on desktop. */
export const MAX_PER_ROW = 6;
/** Objects a cluster shows before "+n" when there are seven or more clusters. */
export const CAP_MANY = 4;
/** Objects a cluster shows in the 4 to 6 cluster grid. */
export const CAP_GRID = 6;

export type Breakpoint = 'desktop' | 'tablet' | 'phone';
export type ClusterMode = 'wide' | 'side' | 'grid' | 'stack';

export interface ClusterLayout {
  breakpoint: Breakpoint;
  /** wide: one cluster; side: side by side; grid: columns; stack: one under the other. */
  mode: ClusterMode;
  /** Cluster columns (1 for wide and stack). */
  columns: number;
  /** Object size inside the clusters. */
  size: 'stage' | 'card';
  /** Objects drawn per cluster before "+n". */
  maxShown: number;
  /** Relative width per cluster in `side` mode (its member count); all 1 otherwise. */
  weights: number[];
  /** Phone: Objects stay in one row that scrolls sideways inside the cluster. */
  scrollRow: boolean;
  /** Phone with seven or more clusters: headers only until one is tapped. */
  collapsible: boolean;
  /** Objects per row inside a cluster: 2 on a phone with one cluster, else at most 6. */
  perRow: number;
}

export interface ClusterSize {
  id: string;
  count: number;
}

export const breakpointFor = (viewportWidth: number): Breakpoint =>
  viewportWidth >= DESKTOP_MIN ? 'desktop' : viewportWidth >= TABLET_MIN ? 'tablet' : 'phone';

/** How many clusters of `CLUSTER_MIN_PX` fit side by side in `width`. */
export const columnsThatFit = (width: number): number =>
  Math.max(1, Math.floor((width + CLUSTER_GAP_PX) / (CLUSTER_MIN_PX + CLUSTER_GAP_PX)));

/**
 * Chooses the Stage layout from the clusters and the viewport. `containerWidth` (the Stage's own
 * width, when known) only matters for side by side: if the clusters would be narrower than 280 px
 * the layout falls back to a grid with as many columns as fit.
 */
export function clusterLayout(
  clusters: readonly ClusterSize[],
  viewportWidth: number,
  containerWidth: number = viewportWidth,
): ClusterLayout {
  const n = clusters.length;
  const breakpoint = breakpointFor(viewportWidth);
  const ones = clusters.map(() => 1);
  const base = {
    breakpoint,
    weights: ones,
    scrollRow: false,
    collapsible: false,
    perRow: MAX_PER_ROW,
    maxShown: STAGE_MAX,
  };
  if (n <= 1) {
    return {
      ...base,
      mode: 'wide',
      columns: 1,
      size: 'stage',
      perRow: breakpoint === 'phone' ? 2 : MAX_PER_ROW,
    };
  }
  if (breakpoint === 'phone') {
    return {
      ...base,
      mode: 'stack',
      columns: 1,
      size: 'card',
      scrollRow: n >= 4 && n <= 6,
      collapsible: n >= 7,
      maxShown: n >= 7 ? CAP_MANY : STAGE_MAX,
      perRow: 3,
    };
  }
  const size = breakpoint === 'desktop' && n <= 3 ? 'stage' : 'card';
  if (n <= 3 && breakpoint === 'desktop') {
    const fit = Math.min(columnsThatFit(containerWidth), n);
    if (fit >= n) {
      return {
        ...base,
        mode: 'side',
        columns: n,
        size,
        weights: clusters.map((c) => Math.max(1, c.count)),
      };
    }
    return { ...base, mode: 'grid', columns: Math.max(2, fit), size };
  }
  const columns = breakpoint === 'desktop' ? 3 : 2;
  return {
    ...base,
    mode: 'grid',
    columns,
    size,
    maxShown: n >= 7 ? CAP_MANY : n >= 4 ? CAP_GRID : STAGE_MAX,
  };
}

// ---- the Dock ----

/** Rough widths of the Dock parts, used to decide when groups collapse into group chips. */
export const DOCK_CHIP_PX = 48;
export const DOCK_LABEL_PX = 72;
export const DOCK_DIVIDER_PX = 17;

export type DockMode = 'full' | 'collapsed';

/**
 * Whether every chip fits in `available` px (label, chips, divider per group); otherwise each group
 * collapses into one group chip. Unknown width (0) keeps the full Dock.
 */
export function dockMode(counts: readonly number[], available: number): DockMode {
  if (available <= 0) return 'full';
  const need = counts.reduce(
    (sum, n, i) => sum + DOCK_LABEL_PX + n * DOCK_CHIP_PX + (i > 0 ? DOCK_DIVIDER_PX : 0),
    0,
  );
  return need <= available ? 'full' : 'collapsed';
}

export type DockItem =
  | { kind: 'device'; key: string; device: UiDevice; clusterId: string }
  | { kind: 'group'; key: string; cluster: Cluster };

/**
 * The focusable chips in order (what arrow keys walk across). Collapsed: one group chip per
 * cluster, followed by that cluster's device chips while it is `open`.
 */
export function dockItems(
  clusters: readonly Cluster[],
  mode: DockMode,
  openId: string | undefined,
): DockItem[] {
  const out: DockItem[] = [];
  for (const cluster of clusters) {
    if (mode === 'collapsed') out.push({ kind: 'group', key: `g:${cluster.id}`, cluster });
    if (mode === 'full' || cluster.id === openId) {
      for (const device of cluster.devices) {
        out.push({ kind: 'device', key: `d:${device.id}`, device, clusterId: cluster.id });
      }
    }
  }
  return out;
}
