// Hooks around the journey: the lane index from the store, the throttled "something happened"
// refetch, and the throttled live-region text. None of them renders per frame.
import type { EventRecord } from '@nexus/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useDevices, useGroups, useServices } from '../../app/hooks';
import { describeActivity, type SentenceContext } from '../../lib/activity/sentence';
import {
  freshEventIds,
  laneIndex,
  maxEventId,
  throttleAnnouncement,
  type AnnouncerState,
  type LaneIndex,
} from './journeyModel';

export interface JourneyNames {
  index: LaneIndex;
  deviceNames: ReadonlyMap<string, string>;
  groupNames: ReadonlyMap<string, string>;
  /** What the words for an event need: its device's names now. */
  context: (e: EventRecord) => SentenceContext;
  /** One line of text for an event, with device and group names when known. */
  line: (e: EventRecord) => string;
}

export function useJourneyNames(): JourneyNames {
  const devices = useDevices();
  const groups = useGroups();
  return useMemo(() => {
    const index = laneIndex(devices, groups);
    const deviceNames = new Map(devices.map((d) => [d.id, d.name]));
    const groupNames = new Map(groups.map((g) => [g.id, g.name]));
    const byId = new Map(devices.map((d) => [d.id, d]));
    const context = (e: EventRecord): SentenceContext => {
      const device = e.deviceId ? byId.get(e.deviceId) : undefined;
      const room = e.deviceId ? index.deviceGroup.get(e.deviceId) : undefined;
      return {
        deviceName: device?.name,
        capabilities: device?.capabilities,
        room: room ? groupNames.get(room) : undefined,
        rooms: groupNames,
      };
    };
    return {
      index,
      deviceNames,
      groupNames,
      context,
      line: (e) => describeActivity(e, context(e)).text,
    };
  }, [devices, groups]);
}

/** Default spacing of live refetches. */
export const LIVE_REFETCH_MS = 1500;

/**
 * Calls `refetch` (throttled: first change at once, later ones at most every `throttleMs`) when the
 * realtime store reports that something an event could come from changed: a device's version,
 * status or group, or a command's status. The first snapshot after loading is the baseline, so
 * opening the page does not refetch by itself.
 */
export function useLiveRefetch(refetch: () => unknown, throttleMs = LIVE_REFETCH_MS): void {
  const { store } = useServices();
  const fn = useRef(refetch);
  useEffect(() => {
    fn.current = refetch;
  });
  useEffect(() => {
    const signature = (): string | null => {
      const s = store.getSnapshot();
      if (!s.loaded) return null;
      const devices = s.devices
        .map(
          (d) => `${d.id}:${d.rev}:${d.status}:${d.state?.version ?? ''}:${d.groupIds.join(',')}`,
        )
        .join('|');
      const commands = Object.values(s.commands)
        .map((c) => `${c.id}:${c.status}`)
        .join('|');
      return `${devices}#${commands}`;
    };
    let baseline = signature();
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      timer = undefined;
      last = Date.now();
      void fn.current();
    };
    const unsubscribe = store.subscribe(() => {
      const sig = signature();
      if (sig === null) return;
      if (baseline === null) {
        baseline = sig;
        return;
      }
      if (sig === baseline) return;
      baseline = sig;
      if (timer !== undefined) return; // a refetch is already scheduled and will see this too
      const wait = last + throttleMs - Date.now();
      if (wait <= 0) fire();
      else timer = setTimeout(fire, wait);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [store, throttleMs]);
}

/**
 * Ids of events that arrived since the previous `events` (not on first paint, and not when older
 * pages load). `arrived` lets a step mount with its entrance animation; `fresh` is the same set
 * for `holdMs` only, so the head glow pulses once. State is derived during render (React's
 * "adjust state when props change" pattern), so a step mounts with the right initial state.
 */
export function useFreshEvents(events: readonly EventRecord[], holdMs = 1300) {
  const [st, setSt] = useState(() => ({
    events,
    max: maxEventId(events),
    arrived: [] as string[],
  }));
  let cur = st;
  if (st.events !== events) {
    const max = maxEventId(events);
    cur = {
      events,
      max: st.max === null || (max !== null && max > st.max) ? max : st.max,
      arrived: freshEventIds(st.max, events),
    };
    setSt(cur);
  }
  const incoming = cur.arrived;
  const [expired, setExpired] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (incoming.length === 0) return;
    const t = setTimeout(() => setExpired(incoming), holdMs);
    return () => clearTimeout(t);
  }, [incoming, holdMs]);
  const arrived = useMemo(() => new Set(incoming), [incoming]);
  const fresh = useMemo(
    () => (expired === incoming ? new Set<string>() : arrived),
    [expired, incoming, arrived],
  );
  return { arrived, fresh, incoming };
}

/** A polite live-region message, announced at most once per `gapMs` (default 5 s). */
export function useAnnouncer(gapMs = 5000): {
  message: string;
  announce: (lines: string[]) => void;
} {
  const [message, setMessage] = useState('');
  const state = useRef<AnnouncerState>({ lastAt: 0, queued: [] });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useRef<(fresh: string[]) => void>(() => {});
  useEffect(() => {
    flush.current = (fresh) => {
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
      const r = throttleAnnouncement(state.current, fresh, Date.now(), gapMs);
      state.current = r.state;
      if (r.text !== undefined) setMessage(r.text);
      if (r.waitMs !== undefined) timer.current = setTimeout(() => flush.current([]), r.waitMs);
    };
  }, [gapMs]);
  useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );
  return { message, announce: (lines) => flush.current(lines) };
}
