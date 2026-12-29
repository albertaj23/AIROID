// Stage -> Dock (docs/design/AIROID_DESIGN.md 9.3). One scroll-linked system:
//   progress 0 -> 0.6   the Stage panel shrinks, the greeting fades, the Objects scale 1 -> 0.42
//   progress past 0.6   the Dock appears (sticky, glass) and takes the Iris and the Object chips
// Reduced motion: no scroll transforms. The Stage is a plain section; a plain sticky Dock appears
// once the Stage has scrolled out of view (IntersectionObserver), with no morph.
import { useMotionValue, useMotionValueEvent, useScroll, useTransform } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { useCanManageAny, useServices } from '../../app/hooks';
import { useClaimIrisHost } from '../brand/IrisHost';
import { DndProvider } from '../dnd';
import { useMotionPreference } from '../../lib/themeCore';
import { scrollToY } from '../../lib/scroll';
import type { Group } from '@nexus/contracts';
import { NEW_GROUP_ID } from './arrangeContext';
import { ArrangeProvider } from './ArrangeProvider';
import { buildClusters, type Cluster } from './clusterLayout';
import { Dock } from './Dock';
import { ExplorerSelection } from './ExplorerSelection';
import { Stage, type StageFx } from './Stage';
import { DOCK_AT, countDevices, greeting as greetingFor } from './stageModel';
import { useClusterLayout } from './useClusterLayout';

export interface StageDockProps {
  /** Every device. */
  devices: readonly UiDevice[];
  /** The hub's groups: one cluster each (empty groups are not drawn). */
  groups: readonly Group[];
  loaded: boolean;
  onOpen: (id: string, key: string) => void;
  /** Opens the group Focus sheet (`?focus=group:<id>`). */
  onOpenGroup: (groupId: string, key: string) => void;
  onMore: () => void;
  /** The Rooms view: shown in the place of the Stage and its Dock. */
  rooms?: ReactNode;
}

/** Overview draws the Iris itself (Stage lg, Dock sm): the Rail brand steps back. */
function ClaimIris() {
  useClaimIrisHost();
  return null;
}

/** Scroll-linked progress: shrinks the Stage and reports when it has become the Dock. */
function useScrollFx(stageRef: RefObject<HTMLElement | null>, setDocked: (d: boolean) => void) {
  const { scrollYProgress } = useScroll({ target: stageRef, offset: ['start start', 'end start'] });
  useMotionValueEvent(scrollYProgress, 'change', (p) => setDocked(p > DOCK_AT));
  useEffect(() => setDocked(scrollYProgress.get() > DOCK_AT), [scrollYProgress, setDocked]);
  const panelHeight = useTransform(scrollYProgress, [0, DOCK_AT], ['100%', '30%']);
  const greetOpacity = useTransform(scrollYProgress, [0, DOCK_AT], [1, 0]);
  const wordOpacity = useTransform(scrollYProgress, [0, DOCK_AT * 0.7], [1, 0]);
  const objScale = useTransform(scrollYProgress, [0, DOCK_AT], [1, 0.42]);
  const objY = useTransform(scrollYProgress, [0, DOCK_AT], [0, -8]);
  return { panelHeight, greetOpacity, wordOpacity, objScale, objY } satisfies StageFx;
}

/** Reduced motion: "docked" simply means the Stage is above the viewport. */
function useStageOutOfView(ref: RefObject<HTMLElement | null>, setDocked: (d: boolean) => void) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([entry]) => {
      if (entry) setDocked(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, setDocked]);
}

/** The Stage at its full height, whatever the scroll position (Arrange mode). */
function useRestFx(): StageFx {
  return {
    panelHeight: useMotionValue('100%'),
    greetOpacity: useMotionValue(1),
    wordOpacity: useMotionValue(1),
    objScale: useMotionValue(1),
    objY: useMotionValue(0),
  };
}

function ScrollStage(p: StageDockProps & Shared) {
  const fx = useScrollFx(p.stageRef, p.setDocked);
  const rest = useRestFx();
  // Compaction pauses while arranging, so every drop zone stays reachable.
  return <StageView {...p} fx={p.arranging ? rest : fx} />;
}

function StaticStage(p: StageDockProps & Shared) {
  useStageOutOfView(p.stageRef, p.setDocked);
  return <StageView {...p} />;
}

interface Shared {
  stageRef: RefObject<HTMLElement | null>;
  setDocked: (d: boolean) => void;
  docked: boolean;
  animate: boolean;
  arranging: boolean;
  clusters: ReturnType<typeof buildClusters>;
}

/** The "New group" cluster takes a place in the layout while arranging. */
const NEW_GROUP_PLACE: Cluster = {
  id: NEW_GROUP_ID,
  name: 'New group',
  ungrouped: false,
  devices: [],
  counts: countDevices([]),
};

function StageView({
  devices,
  clusters,
  groups,
  stageRef,
  loaded,
  docked,
  arranging,
  fx,
  onOpen,
  onOpenGroup,
  onMore,
}: StageDockProps & Shared & { fx?: StageFx }) {
  const { now } = useServices();
  const counts = countDevices(devices);
  const laid = useClusterLayout(arranging ? [...clusters, NEW_GROUP_PLACE] : clusters, stageRef);
  // While arranging every device is on the floor: no "+n", closed headers or sideways scroll.
  const layout = arranging
    ? { ...laid, maxShown: Infinity, collapsible: false, scrollRow: false }
    : laid;
  return (
    <Stage
      clusters={clusters}
      groups={groups}
      layout={layout}
      counts={counts}
      loaded={loaded}
      greeting={greetingFor(new Date(now()).getHours())}
      docked={docked}
      fx={fx}
      onOpen={onOpen}
      onOpenGroup={onOpenGroup}
      onMore={onMore}
    />
  );
}

export function StageDock(props: StageDockProps) {
  const { reduced } = useMotionPreference();
  const stageRef = useRef<HTMLElement>(null);
  const [scrolledPast, setDocked] = useState(false);
  // Off on every fresh visit; with no device left there is nothing to arrange.
  const [wanted, setArranging] = useState(false);
  const admin = useCanManageAny();
  const inRooms = props.rooms !== undefined;
  const arranging = admin && wanted && !inRooms && props.devices.length > 0;
  // The Dock is not a drop target: it stays away while arranging.
  const docked = scrolledPast && !arranging;
  const clusters = useMemo(
    () => buildClusters(props.devices, props.groups, { keepEmpty: arranging }),
    [props.devices, props.groups, arranging],
  );
  const shared: Shared = {
    stageRef,
    setDocked,
    docked,
    arranging,
    animate: !reduced,
    clusters,
  };
  const counts = countDevices(props.devices);
  const toTop = () => scrollToY(0, { smooth: !reduced });

  return (
    <DndProvider>
      <ArrangeProvider on={arranging} onChange={setArranging} clusters={clusters}>
        {inRooms ? (
          props.rooms
        ) : (
          <>
            <ClaimIris />
            <div
              className="hero"
              data-docked={docked ? 'true' : 'false'}
              data-scroll-fx={reduced ? 'off' : 'on'}
            >
              <div className="dock-slot">
                {docked && (
                  <Dock
                    clusters={clusters}
                    counts={counts}
                    animate={!reduced}
                    onOpen={props.onOpen}
                    onOpenGroup={props.onOpenGroup}
                    onTop={toTop}
                  />
                )}
              </div>
              <section ref={stageRef} className="stage-wrap" aria-label="Your devices">
                {reduced ? (
                  <StaticStage {...props} {...shared} />
                ) : (
                  <ScrollStage {...props} {...shared} />
                )}
              </section>
            </div>
          </>
        )}
      </ArrangeProvider>
      <ExplorerSelection />
    </DndProvider>
  );
}
