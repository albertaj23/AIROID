// Turns the loaded events (newest first, as the hub returns them) into the page's lines and days.
// Everything compares neighbours only, so a new page or a live event never regroups older lines.
import type { EventRecord } from '@nexus/contracts';
import { changeOf, stateChanges, type SentenceContext } from './sentence';

/** A command and the state change it caused are this close. */
export const ECHO_MS = 5_000;
/** Changes further apart than this are separate lines. */
export const FOLD_GAP_MS = 60_000;

export type Context = (e: EventRecord) => SentenceContext;

export interface Line {
  /** Stays the same when newer events join the line. */
  key: string;
  /** The newest event: it supplies the words. */
  event: EventRecord;
  /** All events of the line, newest first; more than one is a fold. */
  events: EventRecord[];
  /** For "went offline": how long until it came back, when both are loaded. */
  backAfterMs?: number;
}

export interface Day {
  key: string;
  label: string;
  lines: Line[];
}

const at = (e: EventRecord) => Date.parse(e.timestamp);

/** The calendar day in the person's own time zone. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function dayLabel(ms: number, now: number): string {
  const key = dayKey(ms);
  const today = new Date(now);
  if (key === dayKey(now)) return 'Today';
  // By the calendar, not by 24 hours: a day with a clock change is 23 or 25 hours long.
  const before = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 12);
  if (key === dayKey(before.getTime())) return 'Yesterday';
  const d = new Date(ms);
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long' });
  const month = d.toLocaleDateString('en-GB', { month: 'long' });
  const year = d.getFullYear() === today.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${weekday} ${d.getDate()} ${month}${year}`;
}

/** Drops what another line already says: the state a command caused, the edit behind a move. */
export function withoutEchoes(events: readonly EventRecord[], context: Context): EventRecord[] {
  const commands = new Map<string, EventRecord[]>();
  for (const e of events) {
    if (e.type !== 'command.succeeded' || !e.deviceId) continue;
    const list = commands.get(e.deviceId);
    if (list) list.push(e);
    else commands.set(e.deviceId, [e]);
  }
  const moves = events.filter((e) => e.type === 'device.moved');
  return events.filter((e) => {
    if (e.type === 'device.updated')
      return !moves.some(
        (m) =>
          m.deviceId === e.deviceId &&
          m.actor?.id === e.actor?.id &&
          Math.abs(at(m) - at(e)) <= ECHO_MS,
      );
    if (e.type !== 'device.state_changed' || !e.deviceId) return true;
    const near = (commands.get(e.deviceId) ?? []).filter((c) => Math.abs(at(c) - at(e)) <= ECHO_MS);
    if (near.length === 0) return true;
    const changes = stateChanges(e, context(e));
    return !(
      changes.length > 0 &&
      changes.every((change) =>
        near.some(
          (c) => c.payload.capability === change.capability && c.payload.value === change.value,
        ),
      )
    );
  });
}

/** Whether `older` belongs on the same line as `newer`, its neighbour. */
function folds(newer: EventRecord, older: EventRecord, context: Context): boolean {
  if (!newer.deviceId || newer.deviceId !== older.deviceId) return false;
  if (newer.actor?.id !== older.actor?.id) return false;
  // A command without a name may be anyone's.
  if (!newer.actor && (newer.type === 'command.succeeded' || older.type === 'command.succeeded'))
    return false;
  const a = changeOf(newer, context(newer));
  const b = changeOf(older, context(older));
  if (!a || !b || a.capability !== b.capability) return false;
  // On, off and unlocked each matter by themselves: only values someone slides through fold.
  if (typeof a.value === 'boolean' || typeof b.value === 'boolean' || /lock/i.test(a.capability))
    return false;
  return at(newer) - at(older) <= FOLD_GAP_MS && dayKey(at(newer)) === dayKey(at(older));
}

export function buildLines(events: readonly EventRecord[], context: Context): Line[] {
  const lines: Line[] = [];
  /** The newer "came back" line of each device, waiting for its "went offline". */
  const back = new Map<string, Line>();
  const absorbed = new Set<Line>();
  let previous: EventRecord | undefined;
  for (const e of withoutEchoes(events, context)) {
    const last = lines[lines.length - 1];
    if (last && previous && folds(previous, e, context)) {
      last.events.push(e);
      last.key = e.id;
      previous = e;
      continue;
    }
    const line: Line = { key: e.id, event: e, events: [e] };
    if (e.type === 'device.status_changed' && e.deviceId) {
      const later = back.get(e.deviceId);
      back.delete(e.deviceId);
      if (e.payload.status === 'online') back.set(e.deviceId, line);
      else if (
        e.payload.status === 'offline' &&
        later &&
        dayKey(at(later.event)) === dayKey(at(e))
      ) {
        line.backAfterMs = at(later.event) - at(e);
        line.events.unshift(later.event);
        line.event = e;
        absorbed.add(later);
      }
    }
    lines.push(line);
    previous = e;
  }
  return lines.filter((l) => !absorbed.has(l));
}

export function groupDays(lines: readonly Line[], now: number): Day[] {
  const days: Day[] = [];
  for (const line of lines) {
    const ms = at(line.event);
    const key = dayKey(ms);
    const last = days[days.length - 1];
    if (last && last.key === key) last.lines.push(line);
    else days.push({ key, label: dayLabel(ms, now), lines: [line] });
  }
  return days;
}

/** "20 seconds", "14 minutes", "2 hours". */
export function spanText(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  const [n, unit] =
    s < 60
      ? [s, 'second']
      : s < 3600
        ? [Math.round(s / 60), 'minute']
        : [Math.round(s / 3600), 'hour'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/** The second line of a line that stands for more than one event; otherwise undefined. */
export function lineDetail(line: Line): string | undefined {
  if (line.backAfterMs !== undefined) return `It came back after ${spanText(line.backAfterMs)}`;
  if (line.events.length < 2) return undefined;
  const span = at(line.events[0]!) - at(line.events[line.events.length - 1]!);
  return `${line.events.length} changes in ${spanText(span)}`;
}
