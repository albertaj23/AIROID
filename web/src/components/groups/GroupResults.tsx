// Live per-member results of the last group action plus the summary line
// (docs/design/AIROID_DESIGN.md 18.2, 18.3): "4 of 5 done · 1 failed (Porch light: device offline)".
// Reads the same run as <GroupActions> for the same group. Renders nothing when there is no run.
//
//   <GroupResults groupId={group.id} />
import '../../styles/groups.css';
import { useGroupCommand } from './useGroupCommand';
import { memberStateText } from './groupModel';

export function GroupResults({ groupId }: { groupId: string }) {
  const { lastRun, items, summary, error, clear } = useGroupCommand(groupId);
  if (!lastRun) return null;
  if (lastRun.phase === 'error') {
    return (
      <div className="group-results" data-phase="error">
        <p className="group-results__summary error" role="alert">
          Nothing was sent: {error}
        </p>
        <button type="button" className="group-results__dismiss" onClick={clear}>
          Dismiss
        </button>
      </div>
    );
  }
  const finished = lastRun.phase === 'sent' && summary.finished;
  return (
    <div
      className="group-results"
      data-phase={finished ? 'finished' : 'running'}
      data-failed={summary.failed > 0 ? 'true' : undefined}
    >
      <p className="group-results__summary" role="status">
        {lastRun.phase === 'sending' ? 'Sending…' : summary.text}
      </p>
      {items.length > 0 && (
        <ul className="group-results__list" aria-label="Results per device">
          {items.map((r) => (
            <li key={r.deviceId} data-state={r.state}>
              <span className="group-results__name">{r.name}</span>
              <span className="group-results__state">{memberStateText(r)}</span>
            </li>
          ))}
        </ul>
      )}
      {finished && (
        <button type="button" className="group-results__dismiss" onClick={clear}>
          Dismiss
        </button>
      )}
    </div>
  );
}
