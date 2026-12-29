import type { Capability, ScalarValue } from '@nexus/contracts';
import type { UiCapability, UiDevice } from '../api/tolerant';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useCapabilityCommand, type CommandUiStatus } from '../app/useCapabilityCommand';
import { capabilityLabel, formatValue } from '../lib/format';
import { pop } from '../lib/motion';
import { FormError } from './FormError';
import { AdaptiveSlider } from './widgets/AdaptiveSlider';

type NumericCap = Extract<Capability, { type: 'integer' | 'number' }>;
type EnumCap = Extract<Capability, { type: 'enum' }>;
type StringCap = Extract<Capability, { type: 'string' }>;
type Send = (value: ScalarValue) => void;

/** Segmented buttons for short enums, a select for longer ones. */
const SEGMENTED_MAX = 5;

function Feedback({ applying, status }: { applying: boolean; status: CommandUiStatus }) {
  const okRef = useRef<HTMLSpanElement>(null);
  const succeeded = !applying && status === 'succeeded';
  // pop only once the command has really reached `succeeded` (API/realtime state).
  useEffect(() => {
    if (succeeded) pop(okRef.current);
  }, [succeeded]);
  if (applying || status === 'sending' || status === 'pending') {
    return (
      <span className="feedback feedback--busy" role="status">
        <span className="spinner" aria-hidden="true" />
        Applying…
      </span>
    );
  }
  if (status === 'succeeded') {
    return (
      <span ref={okRef} className="feedback feedback--ok" role="status">
        Applied
      </span>
    );
  }
  return null;
}

function BooleanSwitch({
  value,
  labelId,
  disabled,
  send,
}: {
  value: ScalarValue | undefined;
  labelId: string;
  disabled: boolean;
  send: Send;
}) {
  const on = value === true;
  return (
    <button
      type="button"
      role="switch"
      className="switch"
      aria-checked={on}
      aria-labelledby={labelId}
      disabled={disabled}
      onClick={() => send(!on)}
    >
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span className="switch__text">{on ? 'On' : 'Off'}</span>
    </button>
  );
}

function NumericControl({
  cap,
  value,
  label,
  disabled,
  send,
}: {
  cap: NumericCap;
  value: ScalarValue | undefined;
  label: string;
  disabled: boolean;
  send: Send;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (typeof value === 'number' ? String(value) : '');
  const step = cap.step ?? (cap.type === 'integer' ? 1 : 'any');

  function commit() {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() === '') return;
    const n = Number(draft);
    if (!Number.isFinite(n) || n === value) return;
    send(n);
  }

  return (
    <div className="numeric">
      <AdaptiveSlider
        capability={cap.name}
        valueText={shown === '' ? '—' : cap.unit ? `${shown} ${cap.unit}` : shown}
        aria-label={`${label} slider`}
        min={cap.min}
        max={cap.max}
        step={step}
        value={shown === '' ? cap.min : shown}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="numeric__input">
        <input
          type="number"
          aria-label={label}
          min={cap.min}
          max={cap.max}
          step={step}
          value={shown}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
        />
        {cap.unit && <span className="unit">{cap.unit}</span>}
      </span>
    </div>
  );
}

function EnumControl({
  cap,
  value,
  label,
  disabled,
  send,
}: {
  cap: EnumCap;
  value: ScalarValue | undefined;
  label: string;
  disabled: boolean;
  send: Send;
}) {
  const name = useId();
  if (cap.values.length > SEGMENTED_MAX) {
    return (
      <select
        aria-label={label}
        value={typeof value === 'string' ? value : ''}
        disabled={disabled}
        onChange={(e) => send(e.target.value)}
      >
        {typeof value !== 'string' && <option value="">—</option>}
        {cap.values.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
    );
  }
  return (
    <fieldset className="segmented segmented--radio" disabled={disabled}>
      <legend className="visually-hidden">{label}</legend>
      {cap.values.map((v) => (
        <label key={v} className={value === v ? 'is-selected' : undefined}>
          <input
            type="radio"
            name={name}
            value={v}
            checked={value === v}
            onChange={() => send(v)}
          />
          <span>{v}</span>
        </label>
      ))}
    </fieldset>
  );
}

function StringControl({
  cap,
  value,
  label,
  disabled,
  send,
}: {
  cap: StringCap;
  value: ScalarValue | undefined;
  label: string;
  disabled: boolean;
  send: Send;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const current = typeof value === 'string' ? value : '';
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (draft !== null && draft !== current) send(draft);
    setDraft(null);
  }
  return (
    <form className="inline-form" onSubmit={onSubmit}>
      <input
        type="text"
        aria-label={label}
        maxLength={cap.maxLength}
        value={draft ?? current}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button type="submit" disabled={disabled || draft === null || draft === current}>
        Set
      </button>
    </form>
  );
}

/**
 * One capability, rendered from its definition (FR-UI-04/05): boolean → switch, integer/number →
 * slider + number input, enum → segmented control or select, string → text input, read-only →
 * value. Shows "Applying…" while `desired` differs from `reported`, and the command outcome.
 */
export function CapabilityControl({
  device,
  capability,
}: {
  device: UiDevice;
  capability: UiCapability;
}) {
  const cmd = useCapabilityCommand(device.id);
  const labelId = useId();
  const label = capabilityLabel(capability);
  const reported = device.state?.reported[capability.name];
  const desired = device.state?.desired[capability.name];
  const applying = desired !== undefined && desired !== reported;
  const busy = cmd.status === 'sending';
  const send: Send = (value) => cmd.send({ type: 'set', capability: capability.name, value });

  let control;
  if (capability.type === 'unsupported') {
    // A capability type from a newer hub (ADR-0007): shown, never controlled.
    control = (
      <p className="cap__unsupported muted" data-control="unsupported">
        Unsupported control ({capability.originalType}). Update AIROID to use it.
      </p>
    );
  } else if (!capability.writable) {
    control = (
      <output className="cap__value" aria-labelledby={labelId}>
        {formatValue(reported, capability)}
      </output>
    );
  } else {
    switch (capability.type) {
      case 'boolean':
        control = <BooleanSwitch value={reported} labelId={labelId} disabled={busy} send={send} />;
        break;
      case 'integer':
      case 'number':
        control = (
          <NumericControl
            cap={capability}
            value={reported}
            label={label}
            disabled={busy}
            send={send}
          />
        );
        break;
      case 'enum':
        control = (
          <EnumControl
            cap={capability}
            value={reported}
            label={label}
            disabled={busy}
            send={send}
          />
        );
        break;
      case 'string':
        control = (
          <StringControl
            cap={capability}
            value={reported}
            label={label}
            disabled={busy}
            send={send}
          />
        );
        break;
    }
  }

  return (
    <div className="cap" role="group" aria-labelledby={labelId} data-capability={capability.name}>
      <div className="cap__head">
        <span id={labelId} className="cap__label">
          {label}
          {!capability.writable && capability.type !== 'unsupported' && (
            <span className="muted"> (read-only)</span>
          )}
        </span>
        <Feedback applying={applying} status={cmd.status} />
      </div>
      {control}
      {applying && <p className="muted small">Requested: {formatValue(desired, capability)}</p>}
      <FormError message={cmd.error} />
    </div>
  );
}
