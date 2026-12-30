// The charts behind "Trends". Loaded only when someone opens it.
import { useState } from 'react';
import { useActivityAccess } from '../../app/useActivityAccess';
import { CommandOutcomes } from '../charts/CommandOutcomes';
import { EventsOverTime } from '../charts/EventsOverTime';
import { useRecentEvents } from '../charts/useRecentEvents';
import { LoadingSkeleton, RequiresCanvas } from '../states';

export default function Trends() {
  const recent = useRecentEvents(500);
  const { visible } = useActivityAccess();
  const [by, setBy] = useState<'type' | 'group'>('type');
  if (recent.isPending) return <LoadingSkeleton label="Loading charts…" variant="chart" />;
  if (!recent.data) return <p className="muted">The charts could not be loaded.</p>;
  const events = visible(recent.data);
  return (
    <>
      <div className="chart-toggle" role="group" aria-label="Events chart breakdown">
        {(['type', 'group'] as const).map((b) => (
          <button key={b} type="button" aria-pressed={by === b} onClick={() => setBy(b)}>
            {b === 'type' ? 'By type' : 'By group'}
          </button>
        ))}
      </div>
      <div className="activity-charts">
        <RequiresCanvas>
          <EventsOverTime events={events} by={by} />
          <CommandOutcomes events={events} />
        </RequiresCanvas>
      </div>
    </>
  );
}
