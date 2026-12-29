// The drag-and-drop engine on its own (components/dnd): pointer, touch long press and keyboard.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DndProvider, useDraggable, useDropZone } from '../../src/components/dnd';
import { LONG_PRESS_MS } from '../../src/components/dnd/logic';

const onDrop = vi.fn();

function Item({ id }: { id: string }) {
  const { attach, rootProps, handleProps, isDragging } = useDraggable({
    id,
    payload: [id],
    label: id,
    preview: <span>ghost {id}</span>,
  });
  return (
    <div ref={attach} {...rootProps} data-testid={`item-${id}`} data-dragging={isDragging}>
      <button {...handleProps}>drag {id}</button>
      <input aria-label={`pick ${id}`} type="checkbox" />
    </div>
  );
}

function Zone({ name, x, items = [] }: { name: string; x: number; items?: string[] }) {
  const z = useDropZone({
    id: name,
    label: name,
    count: items.length,
    accepts: (p) => p.some((id) => !items.includes(id)),
    onDrop: (p) => onDrop(name, p),
  });
  return (
    <div
      ref={(el) => {
        z.attach(el);
        if (el)
          el.getBoundingClientRect = () =>
            ({ left: x, right: x + 100, top: 100, bottom: 300 }) as DOMRect;
      }}
      {...z.zoneProps}
      role="group"
      aria-label={name}
      data-over={z.isOver}
      data-leaving={z.isLeaving}
    >
      {items.map((id) => (
        <Item key={id} id={id} />
      ))}
    </div>
  );
}

function Board() {
  return (
    <DndProvider>
      <Zone name="Kitchen" x={0} items={['lamp']} />
      <Zone name="Office" x={200} />
    </DndProvider>
  );
}

const live = () => document.querySelector('[data-dnd-live]')!.textContent;
const at = (x: number, y = 200, pointerType = 'mouse') => ({
  clientX: x,
  clientY: y,
  pointerId: 1,
  button: 0,
  pointerType,
});

afterEach(() => {
  onDrop.mockReset();
  vi.useRealTimers();
});

describe('drag-and-drop engine', () => {
  it('starts after 4 px, highlights the zone, drops the payload and announces it', async () => {
    render(<Board />);
    const item = screen.getByTestId('item-lamp');
    fireEvent.pointerDown(item, at(50));
    fireEvent.pointerMove(window, at(52));
    expect(item).toHaveAttribute('data-dragging', 'false');
    fireEvent.pointerMove(window, at(250));
    expect(item).toHaveAttribute('data-dragging', 'true');
    expect(screen.getByRole('group', { name: 'Office' })).toHaveAttribute('data-over', 'true');
    expect(screen.getByRole('group', { name: 'Kitchen' })).toHaveAttribute('data-leaving', 'true');
    expect(document.querySelector('.dnd-ghost')).toHaveTextContent('ghost lamp');
    fireEvent.pointerUp(window, at(250));
    expect(onDrop).toHaveBeenCalledWith('Office', ['lamp']);
    expect(live()).toBe('Moved lamp to Office. Undo available.');
    // The ghost flies into place and is then removed.
    await waitFor(() => expect(document.querySelector('.dnd-ghost')).toBeNull());
  });

  it('cancels on Escape, on a drop outside every zone and on pointercancel', () => {
    render(<Board />);
    const item = screen.getByTestId('item-lamp');
    for (const end of [
      () => fireEvent.keyDown(window, { key: 'Escape' }),
      () => fireEvent.pointerUp(window, at(600)),
      () => fireEvent.pointerCancel(window, at(600)),
    ]) {
      fireEvent.pointerDown(item, at(50));
      fireEvent.pointerMove(window, at(250));
      fireEvent.pointerMove(window, at(600));
      end();
      expect(item).toHaveAttribute('data-dragging', 'false');
      expect(live()).toBe('Cancelled. lamp stays in Kitchen.');
    }
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('leaves checkboxes alone', () => {
    render(<Board />);
    fireEvent.pointerDown(screen.getByLabelText('pick lamp'), at(50));
    fireEvent.pointerMove(window, at(250));
    expect(screen.getByTestId('item-lamp')).toHaveAttribute('data-dragging', 'false');
  });

  it('needs a 250 ms long press on touch, and a swipe before that scrolls instead', () => {
    vi.useFakeTimers();
    render(<Board />);
    const item = screen.getByTestId('item-lamp');
    fireEvent.pointerDown(item, at(50, 200, 'touch'));
    fireEvent.pointerMove(window, at(50, 240, 'touch'));
    act(() => void vi.advanceTimersByTime(LONG_PRESS_MS + 10));
    expect(item).toHaveAttribute('data-dragging', 'false');
    fireEvent.pointerUp(window, at(50, 240, 'touch'));
    fireEvent.pointerDown(item, at(50, 200, 'touch'));
    act(() => void vi.advanceTimersByTime(LONG_PRESS_MS + 10));
    expect(item).toHaveAttribute('data-dragging', 'true');
    fireEvent.pointerMove(window, at(250, 200, 'touch'));
    fireEvent.pointerUp(window, at(250, 200, 'touch'));
    expect(onDrop).toHaveBeenCalledWith('Office', ['lamp']);
  });

  it('moves by keyboard: pick up, cycle zones, drop; Escape cancels', () => {
    render(<Board />);
    const handle = screen.getByRole('button', { name: 'drag lamp' });
    expect(handle).toHaveAccessibleDescription(/Space or Enter/);
    fireEvent.keyDown(handle, { key: ' ' });
    expect(live()).toBe(
      'Picked up lamp. In Kitchen. Use arrow keys to choose a group, Space to drop, Escape to cancel.',
    );
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(live()).toBe('Over Office, 0 devices');
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(live()).toBe('Over Kitchen, 1 device');
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    fireEvent.keyDown(window, { key: ' ' });
    expect(onDrop).toHaveBeenCalledWith('Office', ['lamp']);

    onDrop.mockReset();
    fireEvent.keyDown(handle, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(live()).toBe('Cancelled. lamp stays in Kitchen.');
    expect(onDrop).not.toHaveBeenCalled();
  });
});
