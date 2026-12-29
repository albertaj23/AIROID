// Rooms (docs/design/AIROID_DESIGN.md 22, plan 3.4): the Overview's second view. One page per
// device group, side by side in a strip that the browser snaps (CSS only: no Lenis or GSAP here).
// Swipe, trackpad, arrow keys and the name pills change page; `?room=<id>` says which is open.
import type { Group } from '@nexus/contracts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { useCanManageAny, useManagePredicate, useNoAccess } from '../../app/hooks';
import { NO_ACCESS_TEXT, NO_ACCESS_TITLE } from '../../lib/accessText';
import { useMotionPreference } from '../../lib/themeCore';
import { GroupActions, GroupResults } from '../groups';
import { useNetworkLabel } from '../networks/createTarget';
import { NavButton } from '../ui/NavButton';
import { RoomTile } from './RoomTile';
import { buildRooms, roomSummary, type Room } from './roomModel';
import './rooms.css';

export interface RoomsProps {
  devices: readonly UiDevice[];
  groups: readonly Group[];
  loaded: boolean;
  /** From `?room=`; may name a room that is not (or no longer) there. */
  roomId: string;
  /** Another page was chosen, or `roomId` had to be replaced. */
  onRoom: (id: string) => void;
  onOpen: (id: string, key: string) => void;
}

/**
 * How long the strip must stand still to have settled. A timer rather than `scrollend`, which
 * Chrome did not fire after a wheel that the snap finished (seen in e2e), and Safari lacks.
 */
const SETTLE_MS = 120;

const pageOf = (strip: HTMLElement) =>
  strip.clientWidth > 0 ? Math.round(strip.scrollLeft / strip.clientWidth) : 0;

/**
 * Keeps the strip and the chosen page in step, both ways: a new choice scrolls the strip, and a
 * strip that the user moved and left chooses the page it rests on.
 */
function useStrip(rooms: readonly Room[], current: number, onRoom: (id: string) => void) {
  const strip = useRef<HTMLDivElement>(null);
  const { reduced } = useMotionPreference();
  const signature = rooms.map((r) => r.id).join(' ');
  const shown = useRef<string | undefined>(undefined);
  /** Where a scroll started here is heading: settling on the way there chooses nothing. */
  const target = useRef<number | undefined>(undefined);
  const latest = useRef({ rooms, current, onRoom });
  useLayoutEffect(() => {
    latest.current = { rooms, current, onRoom };
  });

  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const samePages = shown.current === signature;
    shown.current = signature;
    if (samePages && pageOf(el) === current) return;
    // Glide only between the same pages; new or removed rooms put the strip there at once.
    const behavior = samePages && !reduced ? 'smooth' : 'instant';
    const left = current * el.clientWidth;
    target.current = behavior === 'smooth' ? current : undefined;
    if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior });
    else el.scrollLeft = left;
  }, [current, signature, reduced]);

  const present = rooms.length > 0;
  useEffect(() => {
    const el = strip.current;
    if (!el) return undefined;
    let timer: number | undefined;
    const settle = () => {
      const at = pageOf(el);
      if (target.current !== undefined) {
        if (at === target.current) target.current = undefined;
        return;
      }
      const { rooms: list, current: now, onRoom: choose } = latest.current;
      if (at !== now && list[at]) choose(list[at].id);
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLE_MS);
    };
    // The user took hold of the strip: where it comes to rest is their choice.
    const taken = () => {
      target.current = undefined;
    };
    el.addEventListener('scroll', later, { passive: true });
    for (const type of ['pointerdown', 'wheel', 'touchstart'] as const)
      el.addEventListener(type, taken, { passive: true });
    let width = el.clientWidth;
    const resized = () => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.scrollLeft = latest.current.current * width;
    };
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resized);
    ro?.observe(el);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('scroll', later);
      for (const type of ['pointerdown', 'wheel', 'touchstart'] as const)
        el.removeEventListener(type, taken);
      ro?.disconnect();
    };
  }, [present]);

  return strip;
}

/** The page an arrow, Home or End key leads to (no wrapping: the strip has two ends). */
function keyTarget(key: string, current: number, count: number): number | undefined {
  const to =
    key === 'ArrowLeft'
      ? current - 1
      : key === 'ArrowRight'
        ? current + 1
        : key === 'Home'
          ? 0
          : key === 'End'
            ? count - 1
            : undefined;
  return to === undefined ? undefined : Math.min(count - 1, Math.max(0, to));
}

function RoomPage({
  room,
  group,
  current,
  onOpen,
}: {
  room: Room;
  group: Group | undefined;
  current: boolean;
  onOpen: RoomsProps['onOpen'];
}) {
  const label = useNetworkLabel();
  const mixed = room.networkIds.length > 1;
  const network = room.networkIds.map(label).filter(Boolean).join(', ');
  return (
    <div
      className="room"
      role="tabpanel"
      id={`room-${room.id}`}
      aria-labelledby={`roomtab-${room.id}`}
      // Pages beside the open one are out of reach of the keyboard and screen readers.
      inert={!current}
    >
      <header className="room__head">
        <div className="room__title">
          <h2 className="room__name">{room.name}</h2>
          <p className="room__summary" role="status">
            {roomSummary(room.devices)}
          </p>
          {network && <p className="room__net">{network}</p>}
        </div>
        {group && <GroupActions group={group} members={room.devices} />}
      </header>
      {group && <GroupResults groupId={group.id} />}
      <ul className="room__grid" aria-label={`${room.name} devices`}>
        {room.devices.map((d) => (
          <RoomTile
            key={d.id}
            device={d}
            network={mixed ? label(d.networkId) : undefined}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </div>
  );
}

export function Rooms({ devices, groups, loaded, roomId, onRoom, onOpen }: RoomsProps) {
  const canManage = useManagePredicate();
  const admin = useCanManageAny();
  const noAccess = useNoAccess();
  const label = useNetworkLabel();
  const rooms = useMemo(() => buildRooms(devices, groups, canManage), [devices, groups, canManage]);
  const found = rooms.findIndex((r) => r.id === roomId);
  // A room that went away leaves you where it was; a bad link lands on the first.
  const [last, setLast] = useState(0);
  const current = found >= 0 ? found : Math.max(0, Math.min(last, rooms.length - 1));
  if (current !== last) setLast(current);
  const currentId = rooms[current]?.id;
  useEffect(() => {
    if (loaded && currentId !== undefined && currentId !== roomId) onRoom(currentId);
  }, [loaded, currentId, roomId, onRoom]);
  const strip = useStrip(rooms, current, onRoom);
  const tabs = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const from = e.target as HTMLElement;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
    // Sliders, fields and dialogs keep their own arrow keys.
    if (from.closest('input, select, textarea, [aria-modal="true"]')) return;
    const to = keyTarget(e.key, current, rooms.length);
    const next = to === undefined ? undefined : rooms[to];
    if (!next) return;
    e.preventDefault();
    if (tabs.current?.contains(from))
      tabs.current.querySelectorAll<HTMLElement>('[role="tab"]')[to!]?.focus();
    // The page being left turns inert: hold focus on the strip so it is not lost.
    else if (strip.current?.contains(from)) strip.current.focus({ preventScroll: true });
    if (next.id !== roomId) onRoom(next.id);
  };

  if (rooms.length === 0) {
    return (
      <section className="rooms rooms--empty" aria-label="Rooms">
        {!loaded ? (
          <p role="status">Loading rooms…</p>
        ) : (
          <>
            <h2>{noAccess ? NO_ACCESS_TITLE : 'No rooms yet'}</h2>
            <p className="muted">
              {noAccess
                ? NO_ACCESS_TEXT
                : admin
                  ? 'A room is a device group with devices in it.'
                  : 'Ask an admin to add devices to a group you can use.'}
            </p>
            {admin && <NavButton to="/groups">Manage groups</NavButton>}
          </>
        )}
      </section>
    );
  }

  return (
    <section className="rooms" aria-label="Rooms" onKeyDown={onKeyDown}>
      <div ref={tabs} className="rooms__tabs" role="tablist" aria-label="Choose a room">
        {rooms.map((r, i) => {
          const network = r.networkIds.map(label).filter(Boolean).join(', ');
          return (
            <button
              key={r.id}
              type="button"
              role="tab"
              id={`roomtab-${r.id}`}
              className="rooms__tab"
              aria-selected={i === current}
              aria-controls={`room-${r.id}`}
              tabIndex={i === current ? 0 : -1}
              onClick={() => r.id !== roomId && onRoom(r.id)}
            >
              <span className="rooms__tab-name">{r.name}</span>
              {network && <span className="rooms__tab-net">{network}</span>}
            </button>
          );
        })}
      </div>
      <div ref={strip} className="rooms__strip" role="region" aria-label="Room pages" tabIndex={0}>
        {rooms.map((r, i) => (
          <RoomPage
            key={r.id}
            room={r}
            group={r.ungrouped ? undefined : groups.find((g) => g.id === r.id)}
            current={i === current}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  );
}
