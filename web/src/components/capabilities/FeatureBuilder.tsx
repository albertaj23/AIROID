// The "Add features" builder for an unknown device: one row per capability. Rows are added,
// removed and reordered with buttons (Alt+Up/Down inside a row also moves it).
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  FEATURE_KINDS,
  MAX_FEATURES,
  newFeature,
  type FeatureErrors,
  type FeatureField,
  type FeatureKind,
  type FeatureRow,
} from './featureModel';
import './features.css';

export function FeatureBuilder({
  rows,
  onChange,
  errors,
  showErrors,
}: {
  rows: readonly FeatureRow[];
  onChange: (rows: FeatureRow[]) => void;
  errors: ReadonlyMap<number, FeatureErrors>;
  /** Also show errors of rows the user has not named yet (after a submit attempt). */
  showErrors: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLFieldSetElement>(null);
  const [announce, setAnnounce] = useState('');
  // Where focus belongs after the next render (rows move in the DOM, which drops focus).
  const focusNext = useRef<HTMLElement | string | null>(null);
  useLayoutEffect(() => {
    const target = focusNext.current;
    focusNext.current = null;
    if (!target) return;
    const el =
      typeof target === 'string' ? root.current?.querySelector<HTMLElement>(target) : target;
    el?.focus();
  }, [rows]);

  const update = (key: number, patch: Partial<FeatureRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const add = () => {
    const key = rows.reduce((m, r) => Math.max(m, r.key), 0) + 1;
    focusNext.current = `[data-feature="${key}"] input`;
    onChange([...rows, newFeature(key)]);
    setAnnounce(`Feature ${rows.length + 1} added.`);
  };
  const remove = (i: number) => {
    const next = rows.filter((_, n) => n !== i);
    const neighbour = next[Math.min(i, next.length - 1)];
    focusNext.current = neighbour ? `[data-feature="${neighbour.key}"] input` : '.features__add';
    onChange(next);
    setAnnounce(`Feature ${i + 1} removed.`);
  };
  const move = (i: number, by: -1 | 1) => {
    const to = i + by;
    if (to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [row] = next.splice(i, 1);
    next.splice(to, 0, row!);
    const active = document.activeElement as HTMLElement | null;
    // A "Move" button that reaches the end becomes disabled: go to the opposite one.
    focusNext.current =
      active?.dataset.move && (to === 0 || to === rows.length - 1)
        ? `[data-feature="${row!.key}"] [data-move="${to === 0 ? 'down' : 'up'}"]`
        : active;
    onChange(next);
    setAnnounce(`Feature moved to position ${to + 1} of ${rows.length}.`);
  };
  const onRowKey = (e: KeyboardEvent, i: number) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    move(i, e.key === 'ArrowUp' ? -1 : 1);
  };

  return (
    <fieldset ref={root} className="features">
      <legend>Add features</legend>
      <p className="muted small">
        Describe what the device can do. Alt+Up and Alt+Down move the current feature.
      </p>
      <ol className="features__list">
        {rows.map((row, i) => {
          const n = i + 1;
          const rowErrors = showErrors || row.name.trim() ? errors.get(row.key) : undefined;
          const field = (name: FeatureField) => ({
            'aria-invalid': rowErrors?.[name] ? true : undefined,
            'aria-describedby': rowErrors?.[name] ? `${id}-${row.key}-${name}` : undefined,
          });
          const text = (
            name: 'min' | 'max' | 'step' | 'unit' | 'options' | 'maxLength',
            label: string,
            props: { placeholder?: string; inputMode?: 'decimal' | 'numeric' } = {},
          ) => (
            <label className={`field features__${name}`}>
              <span>{label}</span>
              <input
                {...props}
                {...field(name)}
                value={row[name]}
                onChange={(e) => update(row.key, { [name]: e.target.value })}
              />
            </label>
          );
          return (
            <li
              key={row.key}
              className="features__row"
              data-feature={row.key}
              onKeyDown={(e) => onRowKey(e, i)}
            >
              <div role="group" aria-label={`Feature ${n}`} className="features__fields">
                <label className="field features__name">
                  <span>Feature name</span>
                  <input
                    {...field('name')}
                    maxLength={64}
                    placeholder="e.g. Fan speed"
                    value={row.name}
                    onChange={(e) => update(row.key, { name: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Kind</span>
                  <select
                    value={row.kind}
                    onChange={(e) => update(row.key, { kind: e.target.value as FeatureKind })}
                  >
                    {FEATURE_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Access</span>
                  <select
                    value={row.writable ? 'write' : 'read'}
                    onChange={(e) => update(row.key, { writable: e.target.value === 'write' })}
                  >
                    <option value="write">Controllable</option>
                    <option value="read">Read-only</option>
                  </select>
                </label>
                {row.kind === 'number' && (
                  <>
                    {text('min', 'Minimum', { inputMode: 'decimal' })}
                    {text('max', 'Maximum', { inputMode: 'decimal' })}
                    {text('step', 'Step', { inputMode: 'decimal' })}
                    {text('unit', 'Unit', { placeholder: 'optional' })}
                  </>
                )}
                {row.kind === 'enum' &&
                  text('options', 'Options', { placeholder: 'low, medium, high' })}
                {row.kind === 'string' &&
                  text('maxLength', 'Maximum length', { inputMode: 'numeric' })}
              </div>
              {rowErrors && (
                <ul className="features__errors">
                  {Object.entries(rowErrors).map(([name, message]) => (
                    <li key={name} id={`${id}-${row.key}-${name}`}>
                      {message}
                    </li>
                  ))}
                </ul>
              )}
              <div className="features__tools">
                <button
                  type="button"
                  data-move="up"
                  aria-label={`Move feature ${n} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  Up
                </button>
                <button
                  type="button"
                  data-move="down"
                  aria-label={`Move feature ${n} down`}
                  disabled={i === rows.length - 1}
                  onClick={() => move(i, 1)}
                >
                  Down
                </button>
                <button type="button" aria-label={`Remove feature ${n}`} onClick={() => remove(i)}>
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {showErrors && rows.length === 0 && (
        <p className="features__errors">Add at least one feature.</p>
      )}
      <button
        type="button"
        className="features__add"
        disabled={rows.length >= MAX_FEATURES}
        onClick={add}
      >
        Add feature
      </button>
      <p className="visually-hidden" aria-live="polite">
        {announce}
      </p>
    </fieldset>
  );
}
