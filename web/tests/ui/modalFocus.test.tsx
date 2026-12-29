// useModalFocus: focus goes back to the opener even when the opener was disabled (focus dropped
// to <body>) and the dialog focuses its own field in a later effect (UI2-09 flake, Wave 5D).
import { render, screen, act } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useModalFocus } from '../../src/components/useModalFocus';

function Dialog({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useModalFocus(box);
  useEffect(() => field.current?.focus(), []);
  return (
    <div ref={box} role="dialog" aria-label="Invite created">
      <input ref={field} aria-label="Code" />
      <button type="button" onClick={onClose}>
        Done
      </button>
    </div>
  );
}

function Page() {
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <>
      <input aria-label="Hours" />
      <button type="button" disabled={pending}>
        Create invite
      </button>
      <button type="button" onClick={() => setPending(true)} aria-label="start" />
      <button
        type="button"
        onClick={() => {
          setPending(false);
          setOpen(true);
        }}
        aria-label="finish"
      />
      {open && <Dialog onClose={() => setOpen(false)} />}
    </>
  );
}

describe('useModalFocus', () => {
  it('returns focus to a button that was disabled while the dialog was being opened', () => {
    render(<Page />);
    const hours = screen.getByLabelText('Hours');
    const create = screen.getByRole('button', { name: 'Create invite' });
    act(() => hours.focus());
    act(() => create.focus());
    // The request starts: the button is disabled and the browser drops focus to <body>.
    act(() => screen.getByLabelText('start').click());
    act(() => create.blur());
    expect(document.activeElement).toBe(document.body);
    act(() => screen.getByLabelText('finish').click());
    expect(document.activeElement).toBe(screen.getByLabelText('Code'));
    act(() => screen.getByRole('button', { name: 'Done' }).click());
    expect(document.activeElement).toBe(create);
  });
});
