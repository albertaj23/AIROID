// One device in a room. Tapping anywhere on its face presses the power switch (the switch's hit
// area is stretched over the face in CSS, so it stays the one PowerToggle), the slider is the
// fill that sets brightness or volume on release, and "More" opens the Focus sheet. Everything
// shown is the reported value: nothing moves before the hub confirms it.
import { useRef, useState } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { useCapabilityCommand } from '../../app/useCapabilityCommand';
import { useDeviceCommandPending } from '../../app/useDeviceCommandPending';
import { capabilityLabel, formatValue } from '../../lib/format';
import { pendingCapabilities } from '../../store/merge';
import { FormError } from '../FormError';
import { DeviceObject } from '../objects/DeviceObject';
import { stateCaption } from '../overview/stageModel';
import { PowerToggle } from '../ui/PowerToggle';
import { AdaptiveSlider } from '../widgets/AdaptiveSlider';
import { levelOf } from './roomModel';

type LevelCap = NonNullable<ReturnType<typeof levelOf>>;

function TileLevel({ device, cap }: { device: UiDevice; cap: LevelCap }) {
  const cmd = useCapabilityCommand(device.id);
  const [draft, setDraft] = useState<number>();
  // Release, key up and blur can all follow one gesture: the ref makes it one command.
  const held = useRef<number | undefined>(undefined);
  const reported = device.state?.reported[cap.name];
  const value = typeof reported === 'number' ? reported : undefined;
  const offline = device.status !== 'online';

  const hold = (v: number | undefined) => {
    held.current = v;
    setDraft(v);
  };
  const commit = () => {
    const v = held.current;
    if (v === undefined) return;
    hold(undefined);
    if (v !== value && !offline) cmd.send({ type: 'set', capability: cap.name, value: v });
  };
  const shown = draft ?? value;

  return (
    <div className="rtile__level">
      <AdaptiveSlider
        capability={cap.name}
        valueText={shown === undefined ? '—' : formatValue(shown, cap)}
        aria-label={`${capabilityLabel(cap)}, ${device.name}`}
        min={cap.min}
        max={cap.max}
        step={cap.step ?? (cap.type === 'integer' ? 1 : 'any')}
        value={shown ?? cap.min}
        disabled={offline}
        aria-busy={cmd.status === 'sending' || cmd.status === 'pending' || undefined}
        onChange={(e) => hold(Number(e.target.value))}
        onPointerUp={commit}
        // The browser took the gesture over (the page scrolled): nothing was chosen.
        onPointerCancel={() => hold(undefined)}
        onKeyUp={commit}
        onBlur={commit}
      />
      <FormError message={cmd.error} className="error rtile__error" />
    </div>
  );
}

export function RoomTile({
  device: d,
  network,
  onOpen,
}: {
  device: UiDevice;
  /** Shown when the room spans more than one network. */
  network?: string | undefined;
  onOpen: (id: string, key: string) => void;
}) {
  const sending = useDeviceCommandPending(d.id);
  const pending = sending || pendingCapabilities(d).size > 0;
  const level = levelOf(d);
  return (
    <li
      className="rtile"
      data-device={d.id}
      data-status={d.status}
      data-on={(d.status === 'online' && d.state?.reported.power === true) || undefined}
      data-pending={pending || undefined}
    >
      <div className="rtile__face">
        <span className="rtile__object">
          <DeviceObject device={d} size="card" />
        </span>
        <PowerToggle device={d} />
        <div className="rtile__text">
          <h3 className="rtile__name">{d.name}</h3>
          <p className="rtile__state">
            {stateCaption(d)}
            {pending && <span className="rtile__sending"> · Sending…</span>}
          </p>
          {network && <p className="rtile__net">{network}</p>}
        </div>
      </div>
      {level && <TileLevel device={d} cap={level} />}
      <button
        type="button"
        className="rtile__more"
        aria-haspopup="dialog"
        aria-label={`More, ${d.name}`}
        data-focus-key={`room:${d.id}`}
        data-focus-id={d.id}
        onClick={() => onOpen(d.id, `room:${d.id}`)}
      >
        More
      </button>
    </li>
  );
}
