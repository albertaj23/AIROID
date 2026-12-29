// A dropdown with grouped options, in the design system: the ARIA "select-only combobox" pattern.
// Focus stays on the trigger and `aria-activedescendant` names the highlighted option. Keys:
// Enter/Space/arrows open, arrows/Home/End move, typing jumps to a label, Enter/Space/Tab choose,
// Escape closes without choosing. Positioning is CSS plus CSSOM only (CSP, ADR-0006).
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import './select.css';

export interface SelectOption {
  value: string;
  label: string;
  /** Short secondary text shown at the end of the row, e.g. a count. */
  meta?: string;
}

export interface SelectGroup {
  label?: string;
  options: readonly SelectOption[];
}

const TYPE_AHEAD_MS = 500;
const POPUP_MAX = 460;
const GAP = 8;

export function GroupedSelect({
  label,
  value,
  groups,
  onChange,
  inline = false,
}: {
  label: string;
  value: string;
  groups: readonly SelectGroup[];
  onChange: (value: string) => void;
  /** Label beside the trigger instead of above it. */
  inline?: boolean;
}) {
  const id = useId();
  const options = groups.flatMap((g) => g.options);
  const selected = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const current = options[selected];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selected);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const optionId = (i: number) => `${id}-opt-${i}`;

  // Opens below the trigger, or above when there is more room there.
  useLayoutEffect(() => {
    const el = list.current;
    const at = trigger.current?.getBoundingClientRect();
    if (!open || !el || !at) return;
    const below = window.innerHeight - at.bottom - GAP;
    const above = at.top - GAP;
    const up = below < Math.min(POPUP_MAX, el.scrollHeight) && above > below;
    el.dataset.side = up ? 'top' : 'bottom';
    el.style.setProperty(
      '--select-max',
      `${Math.max(120, Math.min(POPUP_MAX, up ? above : below))}px`,
    );
  }, [open]);

  useEffect(() => {
    if (open)
      document.getElementById(`${id}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, id]);

  const openAt = (i: number) => {
    setActive(Math.min(options.length - 1, Math.max(0, i)));
    setOpen(true);
  };
  const choose = (i: number) => {
    const o = options[i];
    setOpen(false);
    if (o && o.value !== value) onChange(o.value);
  };

  /** The next option whose label starts with what was typed; one repeated letter cycles. */
  const find = (key: string, from: number): number => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > TYPE_AHEAD_MS ? key : t.text + key;
    t.at = now;
    const repeat = [...t.text].every((c) => c === t.text[0]);
    const needle = (repeat ? key : t.text).toLowerCase();
    const start = repeat ? from + 1 : from;
    for (let n = 0; n < options.length; n++) {
      const i = (start + n) % options.length;
      if (options[i]!.label.toLowerCase().startsWith(needle)) return i;
    }
    return -1;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.ctrlKey || e.metaKey) return;
    const typing = typed.current.text !== '' && Date.now() - typed.current.at <= TYPE_AHEAD_MS;
    const printable = e.key.length === 1 && !e.altKey && (e.key !== ' ' || typing);
    if (printable) {
      e.preventDefault();
      const i = find(e.key, open ? active : selected);
      if (!open) openAt(i < 0 ? selected : i);
      else if (i >= 0) setActive(i);
      return;
    }
    const last = options.length - 1;
    if (!open) {
      const to: Record<string, number> = {
        Enter: selected,
        ' ': selected,
        ArrowDown: selected,
        ArrowUp: selected,
        Home: 0,
        End: last,
      };
      const i = to[e.key];
      if (i === undefined) return;
      e.preventDefault();
      openAt(i);
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        setActive((i) => Math.min(last, i + 1));
        break;
      case 'ArrowUp':
        if (e.altKey) choose(active);
        else setActive((i) => Math.max(0, i - 1));
        break;
      case 'Home':
        setActive(0);
        break;
      case 'End':
        setActive(last);
        break;
      case 'Enter':
      case ' ':
        choose(active);
        break;
      case 'Escape':
        e.stopPropagation();
        setOpen(false);
        break;
      case 'Tab':
        choose(active);
        return;
      default:
        return;
    }
    e.preventDefault();
  };

  let index = 0;
  return (
    <div className={`gselect${inline ? ' gselect--inline' : ''}`}>
      <span id={`${id}-label`} className="gselect__label" onClick={() => trigger.current?.focus()}>
        {label}
      </span>
      <div className="gselect__anchor">
        <button
          ref={trigger}
          type="button"
          role="combobox"
          className="gselect__trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-labelledby={`${id}-label`}
          aria-activedescendant={open ? optionId(active) : undefined}
          data-value={current?.value}
          onClick={() => (open ? setOpen(false) : openAt(selected))}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            // A button "clicks" on Space keyup, which would toggle the list a second time.
            if (e.key === ' ') e.preventDefault();
          }}
          onBlur={() => setOpen(false)}
        >
          <span className="gselect__value">{current?.label}</span>
          {current?.meta !== undefined && <span className="gselect__meta">{current.meta}</span>}
          <span className="gselect__chevron" aria-hidden="true" />
        </button>
        <div
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-labelledby={`${id}-label`}
          className="gselect__list"
          hidden={!open}
          // Keeps focus (and so the open list) on the trigger while clicking inside.
          onMouseDown={(e) => e.preventDefault()}
        >
          {groups.map((g, gi) => (
            <div
              key={g.label ?? gi}
              role={g.label ? 'group' : 'presentation'}
              aria-labelledby={g.label ? `${id}-group-${gi}` : undefined}
              className="gselect__group"
            >
              {g.label && (
                <div id={`${id}-group-${gi}`} role="presentation" className="gselect__heading">
                  {g.label}
                </div>
              )}
              {g.options.map((o) => {
                const i = index++;
                return (
                  <div
                    key={o.value}
                    id={optionId(i)}
                    role="option"
                    aria-selected={o.value === value}
                    data-value={o.value}
                    data-active={i === active || undefined}
                    className="gselect__option"
                    onPointerMove={() => setActive(i)}
                    onClick={() => choose(i)}
                  >
                    <span>{o.label}</span>
                    {o.meta !== undefined && <span className="gselect__meta">{o.meta}</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
