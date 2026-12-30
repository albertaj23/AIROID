// The picture at the top of the Activity page: one lane per room, what happened in the last hour
// from oldest to newest.
import { Link } from 'react-router';
import type { UiDevice } from '../../api/tolerant';
import { lineDetail, type Line } from '../../lib/activity/feed';
import { describeActivity } from '../../lib/activity/sentence';
import { hhmm } from '../charts/timeFormat';
import { HUB_KEY, UNGROUPED_KEY, laneKeyOf, laneLabel } from '../journey/journeyModel';
import type { JourneyNames } from '../journey/useJourneyData';
import { EventOrb } from './DeviceIcon';

export const HOUR_MS = 3_600_000;
/** Newest steps drawn per lane; the rest are counted. */
export const LANE_STEPS = 6;

export function LastHour({
  lines,
  names,
  devices,
  now,
}: {
  /** Newest first. */
  lines: readonly Line[];
  names: JourneyNames;
  devices: ReadonlyMap<string, UiDevice>;
  now: number;
}) {
  const lanes = new Map<string, Line[]>();
  for (const line of lines) {
    if (Date.parse(line.event.timestamp) < now - HOUR_MS) continue;
    const key = laneKeyOf(line.event, names.index);
    const list = lanes.get(key);
    if (list) list.push(line);
    else lanes.set(key, [line]);
  }
  const order = [...names.index.groups.map((g) => g.id), UNGROUPED_KEY, HUB_KEY];
  if (lanes.size === 0) return <p className="muted lasthour__none">Nothing in the last hour.</p>;
  return (
    <>
      {order
        .filter((key) => lanes.has(key))
        .map((key) => {
          const all = lanes.get(key)!;
          const label = laneLabel(key, names.index);
          const earlier = all.length - LANE_STEPS;
          return (
            <section className="lane" data-lane={key} key={key}>
              <h3 className="lane__name">
                {label}
                {earlier > 0 && (
                  <Link className="lane__more" to={`/events?group=${encodeURIComponent(key)}`}>
                    {earlier} more
                  </Link>
                )}
              </h3>
              <ol role="list" className="lane__steps" aria-label={`${label} activity`}>
                {all
                  .slice(0, LANE_STEPS)
                  .reverse()
                  .map((line) => {
                    const e = line.event;
                    const s = describeActivity(e, names.context(e));
                    const still = lineDetail(line);
                    return (
                      <li className="step" key={line.key}>
                        <EventOrb
                          device={e.deviceId ? devices.get(e.deviceId) : undefined}
                          deviceId={e.deviceId}
                          tone={s.tone}
                        />
                        <span className="step__text" title={still}>
                          {s.short}
                        </span>
                        <time dateTime={e.timestamp}>{hhmm(Date.parse(e.timestamp))}</time>
                      </li>
                    );
                  })}
              </ol>
            </section>
          );
        })}
    </>
  );
}
