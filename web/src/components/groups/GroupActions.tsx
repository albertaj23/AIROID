// Group actions for one group (docs/design/AIROID_DESIGN.md 18.3): All on / All off, a slider per
// shared numeric capability, a choice per shared enum. Shows what will happen before it is sent
// and asks for confirmation only when more than five devices are affected. Results are shown by
// <GroupResults groupId> (same run, see useGroupCommand.ts).
//
//   <GroupActions group={group} members={devicesInGroup} compact? />
//   compact: a single All on / All off button (cluster headers); no sliders or enums.
import '../../styles/groups.css';
import type { Group, ScalarValue } from '@nexus/contracts';
import { useId, useState } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { capabilityLabel } from '../../lib/format';
import { AdaptiveSlider } from '../widgets/AdaptiveSlider';
import { GroupDialog } from './GroupDialog';
import {
  deviceNoun,
  planGroupActions,
  previewGroupAction,
  type EnumAction,
  type NumericAction,
} from './groupModel';
import { useGroupCommand } from './useGroupCommand';

interface Confirming {
  capability: string;
  value: ScalarValue;
  text: string;
  count: number;
  noun: string;
}

const isOn = (d: UiDevice) => d.status !== 'offline' && d.state?.reported?.['power'] === true;

function initialNumber(members: readonly UiDevice[], a: NumericAction): number {
  for (const d of members) {
    const v = d.state?.reported?.[a.capability];
    if (typeof v === 'number') return Math.min(a.max, Math.max(a.min, v));
  }
  return a.min;
}

export function GroupActions({
  group,
  members,
  compact = false,
}: {
  group: Group;
  members: readonly UiDevice[];
  compact?: boolean;
}) {
  const uid = useId();
  const cmd = useGroupCommand(group.id);
  const plan = planGroupActions(members);
  const [hint, setHint] = useState<string | undefined>(undefined);
  const [drafts, setDrafts] = useState<Record<string, string | number>>({});
  const [confirming, setConfirming] = useState<Confirming | undefined>(undefined);

  if (!plan.power && plan.numeric.length === 0 && plan.enums.length === 0) return null;

  const request = (capability: string, value: ScalarValue, unit?: string) => {
    const p = previewGroupAction(members, capability, value, unit);
    if (p.eligible === 0) return;
    if (p.needsConfirm) {
      const eligible = members.filter((d) =>
        d.capabilities.some((c) => c.name === capability && c.writable),
      );
      setConfirming({
        capability,
        value,
        text: p.text,
        count: p.eligible,
        noun: deviceNoun(eligible),
      });
    } else {
      setHint(undefined);
      cmd.run(capability, value);
    }
  };
  const preview = (capability: string, value: ScalarValue, unit?: string) =>
    setHint(previewGroupAction(members, capability, value, unit).text);
  const hintProps = (capability: string, value: ScalarValue) => ({
    onMouseEnter: () => preview(capability, value),
    onFocus: () => preview(capability, value),
    onMouseLeave: () => setHint(undefined),
    onBlur: () => setHint(undefined),
  });

  const anyOn = members.some(isOn);
  const busy = cmd.pending;

  const numeric = (a: NumericAction) => {
    const value = (drafts[a.capability] as number | undefined) ?? initialNumber(members, a);
    const noun = deviceNoun(
      members.filter((d) => d.capabilities.some((c) => c.name === a.capability && c.writable)),
      a.eligible,
    );
    const shown = a.unit ? `${value} ${a.unit}` : String(value);
    return (
      <div className="group-actions__row group-actions__row--slider" key={a.capability}>
        <label htmlFor={`${uid}-${a.capability}`} className="group-actions__label">
          {a.label}
        </label>
        <AdaptiveSlider
          id={`${uid}-${a.capability}`}
          capability={a.capability}
          valueText={shown}
          min={a.min}
          max={a.max}
          step={a.step}
          value={value}
          aria-label={`${a.label} for ${a.eligible} ${noun}`}
          disabled={busy}
          onChange={(e) => {
            const v = Number(e.target.value);
            setDrafts((d) => ({ ...d, [a.capability]: v }));
            preview(a.capability, v, a.unit);
          }}
        />
        <button
          type="button"
          disabled={busy}
          aria-label={`Apply ${a.label.toLowerCase()} to ${a.eligible} ${noun}`}
          onClick={() => request(a.capability, value, a.unit)}
        >
          Apply
        </button>
      </div>
    );
  };

  const choice = (a: EnumAction) => {
    const value = String(drafts[a.capability] ?? a.values[0]);
    return (
      <div className="group-actions__row" key={a.capability}>
        <label htmlFor={`${uid}-${a.capability}`} className="group-actions__label">
          {a.label}
        </label>
        <select
          id={`${uid}-${a.capability}`}
          value={value}
          disabled={busy}
          aria-label={`${a.label} for ${a.eligible} ${a.eligible === 1 ? 'device' : 'devices'}`}
          onChange={(e) => {
            setDrafts((d) => ({ ...d, [a.capability]: e.target.value }));
            preview(a.capability, e.target.value);
          }}
        >
          {a.values.map((v) => (
            <option key={v} value={v}>
              {capabilityLabel({ name: v })}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          aria-label={`Apply ${a.label.toLowerCase()} to ${a.eligible} ${a.eligible === 1 ? 'device' : 'devices'}`}
          onClick={() => request(a.capability, value)}
        >
          Apply
        </button>
      </div>
    );
  };

  return (
    <div
      className={compact ? 'group-actions group-actions--compact' : 'group-actions'}
      role="group"
      aria-label={`Actions for ${group.name}`}
      data-busy={busy ? 'true' : undefined}
    >
      {plan.power && (
        <div className="group-actions__power">
          {compact ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => request('power', !anyOn)}
              {...hintProps('power', !anyOn)}
            >
              {anyOn ? 'All off' : 'All on'}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => request('power', true)}
                {...hintProps('power', true)}
              >
                All on
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => request('power', false)}
                {...hintProps('power', false)}
              >
                All off
              </button>
            </>
          )}
        </div>
      )}
      {!compact && plan.numeric.map(numeric)}
      {!compact && plan.enums.map(choice)}
      {!compact && (
        <p className="group-actions__preview small muted" aria-live="polite">
          {hint ?? ''}
        </p>
      )}
      {confirming && (
        <GroupDialog
          title={`Apply to ${confirming.count} ${confirming.noun}?`}
          slide
          confirmLabel={`Slide to send to ${confirming.count} ${confirming.noun}`}
          onConfirm={() => {
            const c = confirming;
            setConfirming(undefined);
            setHint(undefined);
            cmd.run(c.capability, c.value);
          }}
          onCancel={() => setConfirming(undefined)}
        >
          <p>{confirming.text}</p>
        </GroupDialog>
      )}
    </div>
  );
}
