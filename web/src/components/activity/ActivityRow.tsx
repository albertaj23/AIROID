import { EventType } from '@nexus/contracts';
import { useId } from 'react';
import { Link } from 'react-router';
import type { UiDevice } from '../../api/tolerant';
import { lineDetail, type Line } from '../../lib/activity/feed';
import { retryFor } from '../../lib/activity/retry';
import { describeActivity, errorCode, type SentenceContext } from '../../lib/activity/sentence';
import { absoluteTime } from '../../lib/format';
import { hhmm, hhmmss } from '../charts/timeFormat';
import { EventOrb } from './DeviceIcon';
import { TryAgain } from './TryAgain';

const KNOWN: ReadonlySet<string> = new Set(EventType.options);
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);

/** What only someone looking into a problem needs; undefined when there is nothing to add. */
function technical(line: Line, unknownType: boolean): string | undefined {
  const { type, payload, id } = line.event;
  if (type !== 'command.failed' && type !== 'connection.failure' && !unknownType) return undefined;
  const error = payload.error as { message?: unknown } | undefined;
  const parts = [
    errorCode(payload) && `Error code: ${errorCode(payload)}`,
    text(error?.message),
    text(payload.adapter) && `Adapter: ${text(payload.adapter)}`,
    text(payload.commandId) && `Command ${text(payload.commandId)}`,
    unknownType && `Kind: ${type as string}`,
    `Event ${id}`,
  ];
  return parts.filter(Boolean).join('. ');
}

export function ActivityRow({
  line,
  context,
  device,
  open,
  onToggle,
}: {
  line: Line;
  context: SentenceContext;
  device: UiDevice | undefined;
  open: boolean;
  onToggle: () => void;
}) {
  const subId = useId();
  const e = line.event;
  const s = describeActivity(e, context);
  const unknownType = !KNOWN.has(e.type);
  const detail = lineDetail(line) ?? s.detail;
  const folded = line.events.length > 1 && line.backAfterMs === undefined;
  const info = technical(line, unknownType);
  const retry = retryFor(e, device?.capabilities);
  const problem = s.categories.includes('problem');
  return (
    <li
      className={problem ? 'activity-line activity-line--problem' : 'activity-line'}
      data-event-id={e.id}
    >
      <div className="activity-row">
        <EventOrb device={device} deviceId={e.deviceId} tone={s.tone} />
        <div className="activity-row__body">
          <p className="activity-row__what">
            {s.parts.map((p, i) =>
              p.name === 'device' && device ? (
                <Link key={i} to={`/devices/${device.id}`}>
                  <b>{p.text}</b>
                </Link>
              ) : p.name ? (
                <b key={i}>{p.text}</b>
              ) : (
                p.text
              ),
            )}
          </p>
          {detail && <p className="activity-row__meta">{detail}</p>}
          {(folded || info) && (
            <button
              type="button"
              className="activity-row__more"
              aria-expanded={open}
              aria-controls={open ? subId : undefined}
              onClick={onToggle}
            >
              {folded ? `${open ? 'Hide' : 'Show'} each change` : 'Details'}
            </button>
          )}
          {retry && device && (
            <TryAgain deviceId={device.id} deviceName={device.name} retry={retry} />
          )}
        </div>
        <time
          className="activity-row__time"
          dateTime={e.timestamp}
          title={absoluteTime(e.timestamp)}
        >
          {hhmm(Date.parse(e.timestamp))}
        </time>
      </div>
      {open && (folded || info) && (
        <div className="activity-sub" id={subId}>
          {folded ? (
            <ul>
              {line.events.map((c) => (
                <li key={c.id}>
                  <span>{describeActivity(c, context).short}</span>
                  <time dateTime={c.timestamp}>{hhmmss(Date.parse(c.timestamp))}</time>
                </li>
              ))}
            </ul>
          ) : (
            <p>{info}</p>
          )}
        </div>
      )}
    </li>
  );
}
