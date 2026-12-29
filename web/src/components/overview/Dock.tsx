// The Dock (docs/design/AIROID_DESIGN.md 9.3): the Stage collapsed into a sticky glass strip below
// the capsule. One 44 px chip per device (the 40 px Object inside shares `layoutId` with its Stage
// twin, so the Object flies between them), a status ring, the summary and a chevron back to the
// top. Chips are one roving tab stop: arrows move, Enter opens the Focus sheet.
// Chips are grouped by cluster (18.1): a short label, the group's chips, a divider. When they do not
// fit, each group collapses into one group chip (stacked mini avatars and a count) that expands in
// place on hover or focus; Enter on a group chip opens the group Focus sheet.
import { m } from 'motion/react';
import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Iris } from '../brand/Iris';
import { DeviceObject } from '../objects/DeviceObject';
import { dockItems, dockMode, memberCountText, type Cluster, type DockMode } from './clusterLayout';
import { rovingIndex, summaryText, type Counts } from './stageModel';

const RING_R = 11;
const RING_C = 2 * Math.PI * RING_R;

/** Online share as a small ring: the text beside it says the same thing in words. */
function DockRing({ counts }: { counts: Counts }) {
  const frac = counts.total === 0 ? 0 : counts.online / counts.total;
  return (
    <svg className="odock__ring" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
      <circle cx="14" cy="14" r={RING_R} className="odock__ring-track" />
      <circle
        cx="14"
        cy="14"
        r={RING_R}
        className="odock__ring-arc"
        strokeDasharray={`${frac * RING_C} ${RING_C}`}
        transform="rotate(-90 14 14)"
      />
    </svg>
  );
}

export interface DockProps {
  clusters: readonly Cluster[];
  counts: Counts;
  /** Animate in (the scroll-linked Dock); false under reduced motion. */
  animate: boolean;
  onOpen: (id: string, key: string) => void;
  onOpenGroup: (groupId: string, key: string) => void;
  onTop: () => void;
}

/** Full or collapsed, from the width the chips have (ResizeObserver; unknown keeps the full Dock). */
function useDockMode(clusters: readonly Cluster[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<DockMode>('full');
  const sig = clusters.map((c) => c.devices.length).join(',');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const counts = sig === '' ? [] : sig.split(',').map(Number);
    const update = () => setMode(dockMode(counts, el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sig]);
  return { ref, mode };
}

function MiniStack({ cluster }: { cluster: Cluster }) {
  return (
    <span className="odock__stack" aria-hidden="true">
      {cluster.devices.slice(0, 3).map((d) => (
        <span key={d.id} className="odock__mini" data-status={d.status}>
          {d.name.trim().charAt(0).toUpperCase()}
        </span>
      ))}
    </span>
  );
}

export function Dock({ clusters, counts, animate, onOpen, onOpenGroup, onTop }: DockProps) {
  const { ref: chipsRef, mode } = useDockMode(clusters);
  const [active, setActive] = useState<{ key: string; clusterId: string } | undefined>();
  const [hover, setHover] = useState<string | undefined>();
  const [focused, setFocused] = useState<string | undefined>();
  // The group whose chip opened a sheet stays expanded while the sheet is up (the page is inert, so
  // focus leaves the Dock), so that closing the sheet can put focus back on that chip.
  const [stick, setStick] = useState<string | undefined>();
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const openId = focused ?? hover ?? stick;
  const items = dockItems(clusters, mode, openId);
  const found = items.findIndex((i) => i.key === active?.key);
  const viaGroup = items.findIndex((i) => i.key === `g:${active?.clusterId}`);
  const current = found >= 0 ? found : Math.max(0, viaGroup);
  const index = new Map(items.map((it, i) => [it.key, i]));

  const setRef = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) refs.current.set(key, el);
    else refs.current.delete(key);
  };
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const next = rovingIndex(i, e.key, items.length);
    if (next === undefined) return;
    e.preventDefault();
    const target = items[next];
    if (!target) return;
    setActive({
      key: target.key,
      clusterId: target.kind === 'group' ? target.cluster.id : target.clusterId,
    });
    refs.current.get(target.key)?.focus();
  }

  function deviceChip(item: Extract<(typeof items)[number], { kind: 'device' }>) {
    const d = item.device;
    const i = index.get(item.key) ?? 0;
    return (
      <m.button
        key={item.key}
        ref={setRef(item.key)}
        layoutId={`obj-${d.id}`}
        type="button"
        className="odock__chip"
        title={d.name}
        aria-label={d.name}
        aria-haspopup="dialog"
        tabIndex={i === current ? 0 : -1}
        data-status={d.status}
        data-dock-chip={d.id}
        data-focus-key={`dock:${d.id}`}
        data-focus-id={d.id}
        onFocus={() => setActive({ key: item.key, clusterId: item.clusterId })}
        onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => onKeyDown(e, i)}
        onClick={() => {
          setStick(item.clusterId);
          onOpen(d.id, `dock:${d.id}`);
        }}
      >
        <DeviceObject device={d} size="dock" />
      </m.button>
    );
  }

  return (
    <m.div
      className="odock"
      role="toolbar"
      aria-label="Devices"
      initial={animate ? { opacity: 0, y: -10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="odock__iris">
        <Iris size="sm" showWordmark={false} interactive={false} />
      </div>
      <div ref={chipsRef} className="odock__chips" data-mode={mode}>
        {clusters.map((c, ci) => {
          const own = items.filter((it) =>
            it.kind === 'group' ? it.cluster.id === c.id : it.clusterId === c.id,
          );
          const groupItem = own.find((it) => it.kind === 'group');
          const gi = groupItem ? (index.get(groupItem.key) ?? 0) : 0;
          return (
            <Fragment key={c.id}>
              {ci > 0 && <span className="odock__divider" aria-hidden="true" />}
              <div
                className="odock__group"
                role="group"
                aria-label={c.name}
                data-open={mode === 'collapsed' && openId === c.id ? 'true' : undefined}
                onPointerEnter={() => setHover(c.id)}
                onPointerLeave={() => setHover(undefined)}
                onFocus={() => {
                  setFocused(c.id);
                  setStick(undefined);
                }}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                    setFocused(undefined);
                }}
              >
                {mode === 'full' ? (
                  <m.span layoutId={`grp-${c.id}`} className="odock__label" title={c.name}>
                    {c.name}
                  </m.span>
                ) : (
                  <m.button
                    ref={setRef(`g:${c.id}`)}
                    layoutId={`grp-${c.id}`}
                    type="button"
                    className="odock__gchip"
                    aria-label={`${c.name}, ${memberCountText(c.devices.length)}`}
                    aria-haspopup={c.ungrouped ? undefined : 'dialog'}
                    aria-expanded={openId === c.id}
                    tabIndex={gi === current ? 0 : -1}
                    data-dock-group={c.id}
                    data-focus-key={`dock-group:${c.id}`}
                    data-focus-gid={c.ungrouped ? undefined : c.id}
                    onFocus={() => setActive({ key: `g:${c.id}`, clusterId: c.id })}
                    onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => onKeyDown(e, gi)}
                    onClick={() => {
                      if (!c.ungrouped) onOpenGroup(c.id, `dock-group:${c.id}`);
                    }}
                  >
                    <MiniStack cluster={c} />
                    <span className="odock__gcount">{c.devices.length}</span>
                  </m.button>
                )}
                {own.map((it) => (it.kind === 'device' ? deviceChip(it) : null))}
              </div>
            </Fragment>
          );
        })}
      </div>
      <div className="odock__summary">
        <DockRing counts={counts} />
        <span className="odock__text">{summaryText(counts)}</span>
      </div>
      <button type="button" className="odock__top" onClick={onTop} aria-label="Back to the Stage">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M6 15 L12 9 L18 15" />
        </svg>
      </button>
    </m.div>
  );
}
