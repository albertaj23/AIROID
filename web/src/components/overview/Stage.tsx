// The Stage (docs/design/AIROID_DESIGN.md 9.3): a wide panel where the devices stand on a floor
// line as live Objects. Scroll effects arrive as optional Motion values (`fx`); without them (reduced
// motion) it is a plain section. Content is never hidden by default (2.4): every motion value starts
// at its visible resting value.
import type { Group } from '@nexus/contracts';
import { m, type MotionValue } from 'motion/react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { GroupActions } from '../groups';
import { durations, easings, spring } from '../../lib/motionTokens';
import { useMotionPreference } from '../../lib/themeCore';
import { Iris } from '../brand/Iris';
import { useDropZone } from '../dnd';
import { isPendingGroup } from '../groups/useMembershipMoves';
import { useGroupCommand } from '../groups/useGroupCommand';
import { BorderBeam } from '../ui/BorderBeam';
import { NavButton } from '../ui/NavButton';
import { useCanManageAny, useNoAccess } from '../../app/hooks';
import { useMoveRules } from '../groups/moveRules';
import { NO_ACCESS_TEXT, NO_ACCESS_TITLE } from '../../lib/accessText';
import { RippleRings } from '../ui/RippleRings';
import { useArrange } from './arrangeContext';
import {
  clusterSummary,
  landingSlot,
  memberCountText,
  type Cluster,
  type ClusterLayout,
} from './clusterLayout';
import { LandingSlot } from './LandingSlot';
import { RESIZED_EVENT, useDraggedDevices, useDragging, useStageResize } from './useDraggedDevices';
import { NewGroupCluster } from './NewGroupCluster';
import { StageSlot } from './StageSlot';
import { summaryText, type Counts } from './stageModel';
import './overview.css';

export interface StageFx {
  panelHeight: MotionValue<string>;
  greetOpacity: MotionValue<number>;
  wordOpacity: MotionValue<number>;
  objScale: MotionValue<number>;
  objY: MotionValue<number>;
}

export interface StageProps {
  /** One cluster per group (Ungrouped last), already ordered. */
  clusters: readonly Cluster[];
  /** The hub's groups (the group actions take the contract Group). */
  groups: readonly Group[];
  layout: ClusterLayout;
  counts: Counts;
  loaded: boolean;
  greeting: string;
  /** While docked the Iris lives in the Dock (only one Iris is mounted at a time). */
  docked: boolean;
  fx?: StageFx;
  onOpen: (id: string, key: string) => void;
  /** Opens the group Focus sheet for a cluster (`?focus=group:<id>`). */
  onOpenGroup: (groupId: string, key: string) => void;
  /** "+n more" on the Ungrouped cluster: go to the explorer. */
  onMore: () => void;
}

function Silhouettes() {
  // Two dim, dashed drawings (a lamp and a plug): decoration only.
  return (
    <div className="stage__ghosts" aria-hidden="true">
      <svg viewBox="0 0 120 120" width="120" height="120" className="stage__ghost">
        <path d="M44 74 L52 40 H68 L76 74 Z" />
        <path d="M60 74 V96 M46 98 H74" />
        <path d="M36 28 L30 22 M84 28 L90 22 M60 22 V14" />
      </svg>
      <svg viewBox="0 0 120 120" width="120" height="120" className="stage__ghost">
        <rect x="34" y="30" width="52" height="58" rx="14" />
        <path d="M50 44 V56 M70 44 V56" />
        <path d="M52 88 V100 M68 88 V100" />
        <circle cx="60" cy="72" r="4" />
      </svg>
    </div>
  );
}

/** Space between the summary line and the top of the Objects (desktop and phone). */
const HEAD_TO_ROW_GAP = 24;

/**
 * The Stage panel is as tall as its content: head, a fixed gap, then the Object row, so the
 * Objects sit just under the summary and the floor line stays at the bottom whatever the viewport
 * or device count. The measured height goes to the wrapper as `--stage-h`; without it (empty
 * Stage, no ResizeObserver) the wrapper keeps its CSS default.
 *
 * While arranging, a change of height (a landing slot wrapping onto a new row) is animated. The row
 * stands on the panel's bottom edge, so its `bottom` runs along to keep its top where it is.
 */
function useStageHeight(
  headRef: RefObject<HTMLElement | null>,
  rowRef: RefObject<HTMLElement | null>,
  active: boolean,
) {
  const { reduced } = useMotionPreference();
  useLayoutEffect(() => {
    const head = headRef.current;
    const row = rowRef.current;
    const wrap = head?.closest<HTMLElement>('.stage-wrap');
    if (!active || !head || !row || !wrap || typeof ResizeObserver === 'undefined')
      return undefined;
    let running: Animation[] = [];
    let measured = false;
    const measure = () => {
      const h = head.offsetTop + head.offsetHeight + HEAD_TO_ROW_GAP + row.offsetHeight;
      const next = `${Math.ceil(h)}px`;
      if (wrap.style.getPropertyValue('--stage-h') === next) return;
      // Read before cancelling: a change during an animation starts from where it is now.
      const from = wrap.offsetHeight;
      running.forEach((a) => a.cancel());
      running = [];
      wrap.style.setProperty('--stage-h', next);
      const to = wrap.offsetHeight;
      const arranging = head.closest('.stage')?.hasAttribute('data-arranging');
      if (measured && arranging && !reduced && from !== to && typeof wrap.animate === 'function') {
        const timing = { duration: durations.base, easing: `cubic-bezier(${easings.out.join()})` };
        running = [
          wrap.animate({ height: [`${from}px`, `${to}px`] }, timing),
          row.animate({ bottom: [`${from - to}px`, '0px'] }, timing),
        ];
      }
      measured = true;
    };
    measure();
    row.addEventListener(RESIZED_EVENT, measure);
    const ro = new ResizeObserver(measure);
    ro.observe(head);
    ro.observe(row);
    return () => {
      ro.disconnect();
      row.removeEventListener(RESIZED_EVENT, measure);
      running.forEach((a) => a.cancel());
      wrap.style.removeProperty('--stage-h');
    };
  }, [headRef, rowRef, active, reduced]);
}

function ClusterFrame({
  cluster,
  group,
  layout,
  open,
  onToggle,
  onOpen,
  onOpenGroup,
  onMore,
}: {
  cluster: Cluster;
  group: Group | undefined;
  layout: ClusterLayout;
  open: boolean;
  onToggle: () => void;
  onOpen: StageProps['onOpen'];
  onOpenGroup: StageProps['onOpenGroup'];
  onMore: () => void;
}) {
  const { id, name, devices } = cluster;
  const shown = devices.slice(0, layout.maxShown);
  const more = devices.length - shown.length;
  const bodyId = `cl-${id}`;
  const arrange = useArrange();
  const { on } = arrange;
  const pending = isPendingGroup(id);
  const rules = useMoveRules();
  const members = new Set(devices.map((d) => d.id));
  const { attach, zoneProps, active, isOver, isSource, isLeaving } = useDropZone({
    id,
    label: name,
    count: devices.length,
    accepts: (ids) => on && !pending && ids.some((x) => !members.has(x)) && rules.into(ids, group),
    onDrop: (ids) => void arrange.move(ids, cluster.ungrouped ? null : id),
    ...(cluster.ungrouped
      ? {
          describeDrop: (item: string, from: string | undefined) =>
            `Removed ${item}${from ? ` from ${from}` : ' from its group'}. Undo available.`,
        }
      : {}),
  });
  const { pending: running } = useGroupCommand(id);
  const dragged = useDraggedDevices();
  const landing = on && active && isOver ? landingSlot(devices, dragged) : undefined;
  const sliding = useDragging();
  const element = useRef<HTMLLIElement | null>(null);
  useStageResize(element, landing);
  const weight = layout.weights[0] ?? 1;
  const weightStyle = layout.mode === 'side' ? ({ '--w': weight } as CSSProperties) : undefined;
  const items = shown.map((d) => (
    <StageSlot key={d.id} device={d} size={layout.size} disabled={pending} onOpen={onOpen} />
  ));
  if (landing) {
    // While arranging every member is drawn (no "+n", nothing collapsed): the index holds as is.
    items.splice(
      landing.index,
      0,
      <LandingSlot key="landing-slot" name={landing.name} more={landing.more} />,
    );
  }
  return (
    <m.li
      ref={(el) => {
        element.current = el;
        attach(el);
      }}
      // A cluster pushed to another place by a slot slides there.
      layout={sliding ? 'position' : false}
      transition={{ layout: spring.snappy }}
      {...(on ? { ...zoneProps, role: 'group', 'aria-label': name } : {})}
      className="cluster"
      data-cluster={id}
      data-active={(on && active) || undefined}
      data-over={(on && isOver && !isSource) || undefined}
      data-open={layout.collapsible ? String(open) : undefined}
      style={weightStyle}
    >
      {(running || (on && isOver && !isSource)) && <BorderBeam />}
      <header className="cluster__head">
        <m.div layoutId={`grp-${id}`} className="cluster__id">
          <h3 className="cluster__title">
            {cluster.ungrouped || on ? (
              name
            ) : (
              <button
                type="button"
                className="cluster__name"
                aria-haspopup="dialog"
                data-focus-key={`cluster:${id}`}
                data-focus-gid={id}
                onClick={() => onOpenGroup(id, `cluster:${id}`)}
              >
                {name}
              </button>
            )}
          </h3>
          <span className="cluster__count">{memberCountText(devices.length)}</span>
        </m.div>
        {devices.length > 0 && <p className="cluster__summary">{clusterSummary(devices)}</p>}
        <div className="cluster__actions" data-slot="group-actions">
          {group && !on && <GroupActions group={group} members={devices} compact />}
        </div>
        {layout.collapsible && (
          <button
            type="button"
            className="cluster__toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={`${open ? 'Hide' : 'Show'} devices in ${name}`}
            onClick={onToggle}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d={open ? 'M6 15 L12 9 L18 15' : 'M6 9 L12 15 L18 9'} />
            </svg>
          </button>
        )}
      </header>
      {on && isLeaving && <p className="cluster__leaving">Leaving {name}</p>}
      {on && arrange.error?.zoneId === id && (
        <p className="cluster__error error" role="alert">
          Could not move: {arrange.error.message}
        </p>
      )}
      {(!layout.collapsible || open) && (
        <ul
          id={bodyId}
          className="cluster__row"
          aria-label={`${name} devices`}
          data-scroll={layout.scrollRow || undefined}
        >
          {items}
          {on && shown.length === 0 && !landing && (
            <li className="cluster__hint">Drop devices here</li>
          )}
          {more > 0 && (
            <li className="stage__slot stage__slot--more">
              <button
                type="button"
                className="stage__more"
                aria-label={`+${more} more`}
                onClick={() => (cluster.ungrouped ? onMore() : onOpenGroup(id, `cluster:${id}`))}
              >
                <span className="stage__more-n">+{more}</span>
                <span>more</span>
              </button>
            </li>
          )}
        </ul>
      )}
      <span className="cluster__floor" aria-hidden="true" />
    </m.li>
  );
}

export function Stage({
  clusters,
  groups,
  layout,
  counts,
  loaded,
  greeting,
  docked,
  fx,
  onOpen,
  onOpenGroup,
  onMore,
}: StageProps) {
  const headRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLUListElement>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const arrange = useArrange();
  const admin = useCanManageAny();
  const noAccess = useNoAccess();
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  useStageHeight(headRef, rowRef, clusters.length > 0);
  const empty = loaded && clusters.length === 0;
  const summary = loaded ? summaryText(counts) : 'Loading devices…';
  const wordStyle = fx ? ({ '--wm': fx.wordOpacity } as CSSProperties) : undefined;
  return (
    <m.div
      className="stage"
      style={fx ? { height: fx.panelHeight } : undefined}
      data-empty={empty || undefined}
      data-arranging={arrange.on || undefined}
      onKeyDown={arrange.shortcut}
    >
      <div ref={headRef} className="stage__head">
        {admin && counts.total > 0 && (
          <div className="stage__tools">
            {arrange.on && (
              <p className="stage__banner">
                Arranging groups ·{' '}
                <button type="button" className="stage__done" onClick={arrange.exit}>
                  Done
                </button>
              </p>
            )}
            <button
              type="button"
              className="stage__arrange"
              aria-pressed={arrange.on}
              aria-keyshortcuts="a"
              data-arrange-toggle=""
              onClick={arrange.toggle}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M4 8 H18 M14 4 L18 8 L14 12 M20 16 H6 M10 12 L6 16 L10 20" />
              </svg>
              Arrange
            </button>
          </div>
        )}
        <m.div className="stage__iris" style={wordStyle}>
          {!docked && <Iris size="lg" showWordmark interactive={false} />}
        </m.div>
        <m.div className="stage__hello" style={fx ? { opacity: fx.greetOpacity } : undefined}>
          <p className="stage__greeting">
            {/* Its own element: the words rise inside it (lib/gsap/overview.ts). */}
            <span key={greeting} data-greeting="">
              {greeting}
            </span>
          </p>
          <p className="stage__summary" role="status">
            {summary}
          </p>
        </m.div>
      </div>

      {clusters.length > 0 ? (
        <m.ul
          ref={rowRef}
          className="stage__row"
          aria-label="Devices on the Stage"
          role={arrange.on ? 'group' : undefined}
          data-mode={layout.mode}
          data-cols={layout.columns}
          data-size={layout.size}
          data-breakpoint={layout.breakpoint}
          style={fx ? { scale: fx.objScale, y: fx.objY } : undefined}
        >
          {clusters.map((c, i) => (
            <ClusterFrame
              key={c.id}
              cluster={c}
              group={groups.find((g) => g.id === c.id)}
              layout={{ ...layout, weights: [layout.weights[i] ?? 1] }}
              open={expanded.has(c.id)}
              onToggle={() => toggle(c.id)}
              onOpen={onOpen}
              onOpenGroup={onOpenGroup}
              onMore={onMore}
            />
          ))}
          {arrange.on && (
            <NewGroupCluster
              weight={layout.mode === 'side' ? (layout.weights[clusters.length] ?? 1) : undefined}
            />
          )}
        </m.ul>
      ) : (
        <div className="stage__empty">
          <div className="rings-host">
            {empty && <RippleRings size={150} step={56} />}
            <Silhouettes />
          </div>
          {empty && !admin && (
            <div className="stage__actions">
              <p className="stage__empty-text">
                {noAccess ? NO_ACCESS_TITLE : 'No devices in your groups yet.'}
              </p>
              <p className="muted small">
                {noAccess ? NO_ACCESS_TEXT : 'Ask an admin to add one to a group you can use.'}
              </p>
            </div>
          )}
          {empty && admin && (
            <div className="stage__actions">
              <p className="stage__empty-text">Nothing is standing here yet.</p>
              <div className="stage__buttons">
                <NavButton to="/devices/new">Add your first device</NavButton>
                <NavButton to="/devices/new#add-discovery">Scan the network</NavButton>
              </div>
            </div>
          )}
        </div>
      )}
      <span className="stage__floor" aria-hidden="true" />
    </m.div>
  );
}
