// The activity journey (docs/design/AIROID_DESIGN.md 18.5): what happened, as a living path.
// One lane per current group (plus Ungrouped and Hub, only when non-empty), one step per real
// event in server order, older steps compacted into a trail. New events enter at the head of their
// lane. Motion owns the entering elements; layout/colour changes are CSS.
import type { EventRecord } from '@nexus/contracts';
import { m } from 'motion/react';
import { useEffect, useId, useMemo, useRef } from 'react';
import { spring } from '../../lib/motionTokens';
import { useMotionPreference } from '../../lib/themeCore';
import { absoluteTime, eventTypeText, relativeTime } from '../../lib/format';
import { useDevices } from '../../app/hooks';
import { DeviceObject } from '../objects/DeviceObject';
import { EventGlyph } from '../states';
import '../../styles/journey.css';
import {
  buildJourney,
  dotLabel,
  summaryText,
  type JourneyLane,
  type JourneyStep,
  type TrailDot,
} from './journeyModel';
import { useAnnouncer, useFreshEvents, useJourneyNames, type JourneyNames } from './useJourneyData';
import { RippleLink } from '../ui/RippleLink';
import { WarpBurst } from '../ui/WarpBurst';
import { useWarpBurst } from '../ui/useWarpBurst';

export const LANES_NOTE = "Lanes show each device's current group";

export interface JourneyProps {
  /** Real events, newest first (server order). */
  events: readonly EventRecord[];
  /** Epoch ms used for relative times and the time window. */
  now: number;
  /** Only events this recent stay at full size (the Overview panel uses 30 minutes). */
  windowMs?: number;
  fullPerLane?: number;
  /** Where a lane's summary pill leads (the Activity page filtered to that lane). */
  laneHref: (laneKey: string) => string;
}

/** Glyph for events that have no device Object: the hub, or a device that no longer exists. */
function HubGlyph({ removed }: { removed: boolean }) {
  return (
    <svg
      className={`journey-glyph${removed ? ' journey-glyph--removed' : ''}`}
      viewBox="0 0 40 40"
      width="40"
      height="40"
      aria-hidden="true"
      focusable="false"
    >
      {removed ? (
        <rect x="9" y="9" width="22" height="22" rx="7" strokeDasharray="3 3" />
      ) : (
        <>
          <rect x="8" y="14" width="24" height="14" rx="5" />
          <circle cx="14" cy="21" r="1.6" className="journey-glyph__led" />
          <path d="M16 10c2.5-2 5.5-2 8 0M13 7c4.5-3.5 9.5-3.5 14 0" />
        </>
      )}
    </svg>
  );
}

function Step({
  step,
  head,
  names,
  now,
  arrived,
  glow,
  reduced,
}: {
  step: JourneyStep;
  head: boolean;
  names: JourneyNames;
  now: number;
  arrived: boolean;
  glow: boolean;
  reduced: boolean;
}) {
  const devices = useDevices();
  const e = step.event;
  const device = e.deviceId ? devices.find((d) => d.id === e.deviceId) : undefined;
  const enter = arrived && !reduced;
  const text = names.line(e);
  return (
    <m.li
      className={`journey-step journey-step--${e.type.replace(/[._]/g, '-')}`}
      data-event-id={e.id}
      data-head={head ? 'true' : undefined}
      data-new={arrived ? 'true' : undefined}
      style={{ '--col': String(step.column + 1) } as React.CSSProperties}
      layout={reduced ? false : 'position'}
      transition={spring.soft}
    >
      <m.span
        className="journey-step__line"
        aria-hidden="true"
        initial={enter ? { scaleX: 0 } : false}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      />
      {glow && !reduced && (
        <m.span
          className="journey-step__glow"
          aria-hidden="true"
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: [0, 0.9, 0], scale: [0.6, 1.25, 1.5] }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        />
      )}
      <m.span
        className="journey-step__object"
        aria-hidden="true"
        initial={enter ? { opacity: 0, scale: 0.4 } : false}
        animate={{ opacity: 1, scale: 1 }}
        transition={spring.snappy}
      >
        {device ? (
          <DeviceObject device={device} size="dock" />
        ) : (
          <HubGlyph removed={Boolean(e.deviceId)} />
        )}
      </m.span>
      <span className="journey-step__glyph" title={eventTypeText(e.type)}>
        <EventGlyph type={e.type} />
        <span className="visually-hidden">{eventTypeText(e.type)}</span>
      </span>
      <span className="journey-step__text">{text}</span>
      <time
        className="journey-step__time muted"
        dateTime={e.timestamp}
        title={absoluteTime(e.timestamp)}
      >
        {relativeTime(e.timestamp, now)}
      </time>
    </m.li>
  );
}

function Dot({ dot, names, now }: { dot: TrailDot; names: JourneyNames; now: number }) {
  const tipId = useId();
  const shown = dot.events.slice(0, 6);
  return (
    <span
      className="journey-dot"
      tabIndex={0}
      role="img"
      aria-label={dotLabel(dot, now)}
      aria-describedby={tipId}
    >
      <span className="journey-dot__n" aria-hidden="true">
        {dot.count > 1 ? dot.count : ''}
      </span>
      <span id={tipId} role="tooltip" className="journey-dot__tip">
        {shown.map((e) => (
          <span key={e.id} className="journey-dot__line">
            {names.line(e)}
          </span>
        ))}
        {dot.events.length > shown.length && (
          <span className="journey-dot__line muted">+{dot.events.length - shown.length} more</span>
        )}
      </span>
    </span>
  );
}

function Lane({
  lane,
  names,
  now,
  arrived,
  fresh,
  reduced,
  href,
}: {
  lane: JourneyLane;
  names: JourneyNames;
  now: number;
  arrived: ReadonlySet<string>;
  fresh: ReadonlySet<string>;
  reduced: boolean;
  href: string;
}) {
  const hasTrail = lane.dots.length > 0 || lane.summary !== undefined;
  return (
    <section className="journey-lane" data-lane={lane.key}>
      <h3 className="journey-lane__label">{lane.label}</h3>
      <ol role="list" className="journey-lane__list" aria-label={`${lane.label} activity`}>
        {lane.steps.map((s, i) => (
          <Step
            key={s.event.id}
            step={s}
            head={i === 0}
            names={names}
            now={now}
            arrived={arrived.has(s.event.id)}
            glow={i === 0 && fresh.has(s.event.id)}
            reduced={reduced}
          />
        ))}
        {hasTrail && (
          <li className="journey-trail">
            {lane.summary && (
              <RippleLink className="journey-pill" to={href}>
                {summaryText(lane.summary, now)}
              </RippleLink>
            )}
            <span className="journey-trail__dots">
              {[...lane.dots].reverse().map((d) => (
                <Dot key={d.startMs} dot={d} names={names} now={now} />
              ))}
            </span>
          </li>
        )}
      </ol>
    </section>
  );
}

export function Journey({ events, now, windowMs, fullPerLane, laneHref }: JourneyProps) {
  const names = useJourneyNames();
  const { reduced } = useMotionPreference();
  const { arrived, fresh, incoming } = useFreshEvents(events);
  // Fresh activity gets a short contained warp behind the journey (design 20.2).
  const { burst, play } = useWarpBurst();
  useEffect(() => {
    if (incoming.length > 0) play();
  }, [incoming, play]);
  const journey = useMemo(
    () => buildJourney(events, names.index, { now, windowMs, fullPerLane }),
    [events, names.index, now, windowMs, fullPerLane],
  );
  const { message, announce } = useAnnouncer();

  // Announce new events politely, at most once per 5 s, oldest to newest.
  const lastIncoming = useRef<string[]>([]);
  useEffect(() => {
    if (incoming.length === 0 || lastIncoming.current === incoming) return;
    lastIncoming.current = incoming;
    const byId = new Map(events.map((e) => [e.id, e]));
    announce(
      [...incoming]
        .reverse()
        .map((id) => byId.get(id))
        .filter((e): e is EventRecord => e !== undefined)
        .map((e) => names.line(e)),
    );
  }, [incoming, events, names, announce]);

  // Keep the newest end in view while the reader has not scrolled away from it.
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const headId = events[0]?.id;
  useEffect(() => {
    const el = scroller.current;
    if (!el || !stick.current) return;
    if (typeof el.scrollTo === 'function' && !reduced)
      el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
    else el.scrollLeft = el.scrollWidth;
  }, [headId, reduced]);

  const trailSlots = Math.max(0, ...journey.lanes.map((l) => l.dots.length));
  const anySummary = journey.lanes.some((l) => l.summary);
  const hasTrail = journey.lanes.some((l) => l.dots.length > 0 || l.summary);
  const vars = {
    '--journey-cols': Math.max(1, journey.columns),
    '--journey-trail-w': hasTrail ? `${trailSlots * 1.6 + (anySummary ? 12 : 0)}rem` : '0rem',
  } as React.CSSProperties;

  if (journey.lanes.length === 0) return null;
  return (
    <div
      className={burst ? 'journey warp-host' : 'journey'}
      data-motion={reduced ? 'reduced' : 'full'}
    >
      <WarpBurst burst={burst} />
      <p className="journey__note small muted">{LANES_NOTE}</p>
      <div
        className="journey__scroll"
        ref={scroller}
        onScroll={(ev) => {
          const el = ev.currentTarget;
          stick.current = el.scrollWidth - el.clientWidth - el.scrollLeft < 48;
        }}
      >
        <div className="journey__lanes" style={vars}>
          {journey.lanes.map((lane) => (
            <Lane
              key={lane.key}
              lane={lane}
              names={names}
              now={now}
              arrived={arrived}
              fresh={fresh}
              reduced={reduced}
              href={laneHref(lane.key)}
            />
          ))}
        </div>
      </div>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {message}
      </div>
    </div>
  );
}
