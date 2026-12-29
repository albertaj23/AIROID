// A code entered in one real <input>, drawn as 5 + 5 cells over it, so paste, autofill, selection
// and screen readers work as they do in any field. The cells are decoration.
import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { CODE_LENGTH, tidyAccessCode } from '../../lib/accessCode';
import '../../styles/code.css';

export function CodeInput({
  label,
  value,
  onChange,
  hint,
  invalid,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (code: string) => void;
  hint: ReactNode;
  invalid?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const cells = useRef<HTMLSpanElement>(null);
  const [selection, setSelection] = useState<readonly [number, number] | null>(null);
  const read = (el: HTMLInputElement) =>
    setSelection([el.selectionStart ?? 0, el.selectionEnd ?? 0]);

  const cell = (i: number) => {
    const [from, to] = selection ?? [-1, -1];
    const caret = selection !== null && from === to && Math.min(from, CODE_LENGTH - 1) === i;
    return (
      <span
        key={i}
        className="code__cell"
        data-filled={value[i] ? '' : undefined}
        data-caret={caret ? '' : undefined}
        data-selected={i >= from && i < to ? '' : undefined}
      >
        {value[i] ?? ''}
      </span>
    );
  };
  const half = CODE_LENGTH / 2;

  return (
    <div className="field code">
      <label htmlFor={id}>{label}</label>
      <span className="code__box">
        <span className="code__cells" ref={cells} aria-hidden="true">
          <span className="code__half">{Array.from({ length: half }, (_, i) => cell(i))}</span>
          <span className="code__dash" />
          <span className="code__half">
            {Array.from({ length: half }, (_, i) => cell(half + i))}
          </span>
        </span>
        <input
          id={id}
          ref={inputRef}
          className="code__input"
          // "one-time-code" lets a phone or password manager offer a copied code.
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-describedby={`${id}-hint`}
          aria-invalid={invalid || undefined}
          value={value}
          onChange={(e) => {
            const el = e.currentTarget;
            const at = el.selectionStart ?? el.value.length;
            const next = tidyAccessCode(el.value);
            const caret = Math.min(tidyAccessCode(el.value.slice(0, at)).length, next.length);
            // Written first, so React finds the value in place and leaves the caret alone.
            el.value = next;
            el.setSelectionRange(caret, caret);
            read(el);
            onChange(next);
          }}
          onFocus={(e) => read(e.currentTarget)}
          onBlur={() => setSelection(null)}
          onSelect={(e) => read(e.currentTarget)}
          onClick={(e) => {
            // The hidden text does not line up with the cells: put the caret in the cell hit.
            const el = e.currentTarget;
            if (el.selectionStart !== el.selectionEnd) return;
            const hit = [...(cells.current?.querySelectorAll('.code__cell') ?? [])].findIndex(
              (c) => e.clientX < c.getBoundingClientRect().right,
            );
            const at = Math.min(hit < 0 ? value.length : hit, value.length);
            el.setSelectionRange(at, at);
            read(el);
          }}
        />
      </span>
      <small id={`${id}-hint`} className="muted small">
        {hint}
      </small>
    </div>
  );
}
