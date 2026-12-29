// Group actions (docs/design/AIROID_DESIGN.md 18.3, ADR-0011), shared API for the Groups page and
// the Overview clusters (UI3-02):
//
//   const { run, pending, items, summary, error, clear } = useGroupCommand(groupId);
//
//   run(capability, value)  sends ONE POST /groups/:id/commands with a fresh idempotency key.
//   pending                 true from the click until every submitted member has a final result.
//   items                   per member: { deviceId, name, state, message? } (MemberResult).
//                           state: waiting | succeeded | failed | timed_out | rejected | skipped.
//                           Each submitted member follows its own command via the store, the
//                           same source single-device commands use (POST response, command:result).
//   summary                 { text, finished, submitted, succeeded, failed, waiting, skipped };
//                           text is e.g. "4 of 5 done · 1 failed (Porch light: device offline)".
//   error                   set when the POST itself failed (nothing was sent).
//   clear()                 dismisses the last run.
//
// Every component that calls this hook for the same groupId sees the same run, so <GroupActions>
// and <GroupResults> can sit in different places. Sibling files in this folder:
//   <GroupActions group members compact? />   buttons, sliders, enums, preview, >5 confirmation
//   <GroupResults groupId />                  live per-member results and the summary line
//   <MoveConfirm …/> and useMoveConfirm()     "Move X from A to B?" dialog
import type { ScalarValue } from '@nexus/contracts';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useServices } from '../../app/hooks';
import { groupResults, summarizeResults, type GroupSummary, type MemberResult } from './groupModel';
import { groupRunsFor, type GroupRun } from './groupRuns';

export interface GroupCommandState {
  run: (capability: string, value: ScalarValue) => void;
  pending: boolean;
  items: MemberResult[];
  summary: GroupSummary;
  error: string | undefined;
  /** The last run, or undefined when there is none (or it was dismissed). */
  lastRun: GroupRun | undefined;
  clear: () => void;
}

export function useGroupCommand(groupId: string): GroupCommandState {
  const services = useServices();
  const runs = groupRunsFor(services);
  const { store } = services;
  const lastRun = useSyncExternalStore(
    runs.subscribe,
    () => runs.get(groupId),
    () => runs.get(groupId),
  );
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const items = useMemo(
    () =>
      lastRun?.response
        ? groupResults(
            lastRun.response,
            snap.commands,
            (id) => snap.byId[id]?.name,
            lastRun.capability,
          )
        : [],
    [lastRun, snap],
  );
  const summary = useMemo(() => summarizeResults(items), [items]);

  const run = useCallback(
    (capability: string, value: ScalarValue) => {
      void runs.run(groupId, capability, value);
    },
    [runs, groupId],
  );
  const clear = useCallback(() => runs.clear(groupId), [runs, groupId]);

  const pending = lastRun?.phase === 'sending' || (lastRun?.phase === 'sent' && !summary.finished);
  return { run, pending, items, summary, error: lastRun?.error, lastRun, clear };
}
