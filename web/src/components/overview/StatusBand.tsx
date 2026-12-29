// The Overview's status ring (docs/design/AIROID_DESIGN.md 9.4): the ECharts ring where a canvas
// exists, and the same three counts as plain text where it does not (very old or embedded views,
// and the jsdom test environment). Real counts either way.
import { useState } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { StatusRing } from '../charts/StatusRing';
import { canDraw } from './canDraw';
import { countDevices } from './stageModel';

export function StatusBand({ devices }: { devices: readonly UiDevice[] }) {
  const [ok] = useState(canDraw);
  if (ok) return <StatusRing devices={devices} />;
  const c = countDevices(devices);
  return (
    <section className="panel overview-card" aria-labelledby="status-band-title">
      <h2 id="status-band-title">Device status</h2>
      <dl className="facts">
        <div>
          <dt>Online</dt>
          <dd>{c.online}</dd>
        </div>
        <div>
          <dt>Offline</dt>
          <dd>{c.offline}</dd>
        </div>
        <div>
          <dt>Unknown</dt>
          <dd>{c.unknown}</dd>
        </div>
      </dl>
    </section>
  );
}
