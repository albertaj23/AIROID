// /design gallery section for the power switch: sample states only, no commands are sent.
import { useState } from 'react';
import { PowerSwitch } from './PowerToggle';

export function PowerToggleGallery() {
  const [on, setOn] = useState(true);
  return (
    <section className="gallery__section" aria-labelledby="g-power">
      <h2 id="g-power">Power switch</h2>
      <p className="gallery__note">Sample states. Only the first one can be toggled.</p>
      <div className="gallery__row">
        <PowerSwitch deviceName="Sample lamp" on={on} onToggle={() => setOn((v) => !v)} />
        <PowerSwitch deviceName="Sample off" on={false} onToggle={() => {}} />
        <PowerSwitch deviceName="Sample pending" on={false} pending onToggle={() => {}} />
        <PowerSwitch
          deviceName="Sample failed"
          on={false}
          error="Sample error"
          onToggle={() => {}}
        />
        <PowerSwitch deviceName="Sample offline" on unavailable="Offline" onToggle={() => {}} />
      </div>
    </section>
  );
}
