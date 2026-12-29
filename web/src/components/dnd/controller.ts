// State machine of one drag-and-drop surface (one per <DndProvider>): pointer and keyboard input,
// zone registry, auto-scroll and the ghost's position. React reads it through useSyncExternalStore.
// The ghost element is owned here alone: it follows the pointer by CSSOM transform and Motion's
// `animate` flies it home or into place (one animation owner per element; no inline styles in
// markup, ADR-0006).
import { animate } from 'motion/react';
import type { ReactNode } from 'react';
import { spring } from '../../lib/motionTokens';
import {
  LONG_PRESS_MS,
  MOVE_THRESHOLD_PX,
  TOUCH_SLOP_PX,
  contains,
  defaultMessages,
  edgeStep,
  stepZone,
  travelled,
  zoneAt,
  type DndMessages,
  type Point,
} from './logic';
import { scrollByNow } from '../../lib/scroll';

export interface DragSource {
  id: string;
  payload: string[];
  /** Spoken name, e.g. "Hall light" or "3 devices". */
  label: string;
  /** What the ghost shows. */
  preview?: ReactNode;
  disabled?: boolean;
}

export interface ZoneOptions {
  id: string;
  label: string;
  /** Spoken member count ("Over Living room, 4 devices"). */
  count?: number;
  accepts: (payload: string[]) => boolean;
  onDrop: (payload: string[]) => void;
  /** Replaces the "Moved X to Y" announcement for drops on this zone. */
  describeDrop?: (item: string, from: string | undefined) => string;
}

export interface ZoneEntry {
  element: () => HTMLElement | null;
  options: () => ZoneOptions;
}

export interface DragState {
  phase: 'idle' | 'dragging';
  mode: 'pointer' | 'keyboard';
  itemId: string | null;
  payload: readonly string[];
  label: string;
  preview: ReactNode;
  originId: string | null;
  overId: string | null;
  /** Ids just dropped whose ghost is still in flight: hide them until it lands. */
  landing: readonly string[];
}

const IDLE: DragState = {
  phase: 'idle',
  mode: 'pointer',
  itemId: null,
  payload: [],
  label: '',
  preview: null,
  originId: null,
  overId: null,
  landing: [],
};

/** The flight's safety net: the ghost is removed even if animation frames stop. */
const FLIGHT_MAX_MS = 700;

interface Press {
  source: DragSource;
  element: HTMLElement;
  start: Point;
  pointerId: number;
  touch: boolean;
  cleanup: () => void;
}

export class DndController {
  private state: DragState = IDLE;
  private listeners = new Set<() => void>();
  private zones = new Map<string, ZoneEntry>();
  private press: Press | null = null;
  private stopDrag: (() => void) | null = null;
  private ghost: HTMLElement | null = null;
  private pointer: Point = { x: 0, y: 0 };
  /** Pointer position inside the dragged element, so the ghost does not jump on pick up. */
  private grab: Point = { x: 0, y: 0 };
  private home: { left: number; top: number } | null = null;
  private frame = 0;
  private flight = 0;
  private sourceElement: HTMLElement | null = null;
  private liveText = '';
  private liveListeners = new Set<() => void>();

  reduced = false;
  messages: DndMessages = defaultMessages;

  configure(reduced: boolean, messages: DndMessages): void {
    this.reduced = reduced;
    this.messages = messages;
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = (): DragState => this.state;

  subscribeLive = (l: () => void): (() => void) => {
    this.liveListeners.add(l);
    return () => this.liveListeners.delete(l);
  };
  getLive = (): string => this.liveText;

  announce(text: string): void {
    this.liveText = text;
    for (const l of this.liveListeners) l();
  }

  registerZone(id: string, entry: ZoneEntry): () => void {
    this.zones.set(id, entry);
    return () => {
      if (this.zones.get(id) === entry) this.zones.delete(id);
    };
  }

  setGhost(el: HTMLElement | null): void {
    this.ghost = el;
    if (el) this.placeGhost();
  }

  // ---- pointer ----

  /** pointerdown on a draggable. Nothing happens until the threshold or long press is reached. */
  pointerDown(
    e: { button: number; clientX: number; clientY: number; pointerId: number; pointerType: string },
    element: HTMLElement,
    source: DragSource,
  ): void {
    if (e.button !== 0 || source.disabled || this.state.phase !== 'idle') return;
    this.cancelPress();
    const touch = e.pointerType === 'touch';
    const start = { x: e.clientX, y: e.clientY };
    let timer: number | undefined;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== this.press?.pointerId) return;
      const at = { x: ev.clientX, y: ev.clientY };
      if (this.state.phase === 'dragging') {
        this.moveTo(at);
        return;
      }
      const d = travelled(start, at);
      if (touch) {
        if (d > TOUCH_SLOP_PX) this.cancelPress();
      } else if (d >= MOVE_THRESHOLD_PX) {
        this.startPointerDrag(at);
      }
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== this.press?.pointerId) return;
      if (this.state.phase === 'dragging') {
        this.moveTo({ x: ev.clientX, y: ev.clientY });
        this.suppressClick();
        this.drop();
      }
      this.cancelPress();
    };
    const abort = () => {
      if (this.state.phase === 'dragging') this.cancel();
      this.cancelPress();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (this.state.phase === 'dragging') {
        ev.preventDefault();
        ev.stopPropagation();
        this.suppressClick();
      }
      abort();
    };
    // Once a touch drag is running the page must not scroll under the finger.
    const touchMove = (ev: Event) => {
      if (this.state.phase === 'dragging' && ev.cancelable) ev.preventDefault();
    };
    const menu = (ev: Event) => {
      if (touch) ev.preventDefault();
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', abort);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', abort);
    window.addEventListener('contextmenu', menu, true);
    element.addEventListener('touchmove', touchMove, { passive: false });

    this.press = {
      source,
      element,
      start,
      pointerId: e.pointerId,
      touch,
      cleanup: () => {
        if (timer !== undefined) window.clearTimeout(timer);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', abort);
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('blur', abort);
        window.removeEventListener('contextmenu', menu, true);
        element.removeEventListener('touchmove', touchMove);
      },
    };
    if (touch) timer = window.setTimeout(() => this.startPointerDrag(start), LONG_PRESS_MS);
  }

  private cancelPress(): void {
    this.press?.cleanup();
    this.press = null;
  }

  private startPointerDrag(at: Point): void {
    const press = this.press;
    if (!press || this.state.phase !== 'idle') return;
    const rect = press.element.getBoundingClientRect();
    this.grab = { x: press.start.x - rect.left, y: press.start.y - rect.top };
    this.pointer = at;
    this.begin(press.source, press.element, 'pointer');
    document.documentElement.setAttribute('data-dnd-dragging', '');
    window.getSelection()?.removeAllRanges();
    this.moveTo(at);
    const tick = () => {
      this.autoScroll();
      this.frame = window.requestAnimationFrame(tick);
    };
    if (window.requestAnimationFrame) this.frame = window.requestAnimationFrame(tick);
  }

  private moveTo(at: Point): void {
    this.pointer = at;
    this.placeGhost();
    this.setOver(this.hit(at));
  }

  private placeGhost(): void {
    if (!this.ghost) return;
    if (this.state.phase === 'dragging') {
      const x = this.state.mode === 'pointer' ? this.pointer.x - this.grab.x : 0;
      const y = this.state.mode === 'pointer' ? this.pointer.y - this.grab.y : 0;
      this.ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }

  private hit(at: Point): string | null {
    const accepting = this.order();
    // elementFromPoint respects stacking (a sticky tray over another zone); boxes are the fallback.
    const top = document.elementFromPoint?.(at.x, at.y)?.closest('[data-dnd-zone]');
    if (top) {
      const id = top.getAttribute('data-dnd-zone')!;
      return accepting.includes(id) ? id : null;
    }
    return zoneAt(
      at,
      accepting.map((id) => ({
        id,
        box: this.zones.get(id)!.element()!.getBoundingClientRect(),
      })),
    );
  }

  private autoScroll(): void {
    const { x, y } = this.pointer;
    let moved = false;
    for (const entry of this.zones.values()) {
      const el = entry.element();
      if (!el) continue;
      // Long zones scroll on their own; so does anything scrollable inside a zone.
      for (const box of [el, ...el.querySelectorAll<HTMLElement>('[data-dnd-scroll]')]) {
        if (box.scrollHeight <= box.clientHeight) continue;
        const r = box.getBoundingClientRect();
        if (!contains(r, this.pointer)) continue;
        const dy = edgeStep(y, r.top, r.bottom);
        if (dy) {
          box.scrollTop += dy;
          moved = true;
        }
      }
    }
    const dx = edgeStep(x, 0, window.innerWidth);
    const dy = edgeStep(y, 0, window.innerHeight);
    if (dx || dy) {
      scrollByNow(dx, dy);
      moved = true;
    }
    if (moved) this.setOver(this.hit(this.pointer));
  }

  /** A drag ends in a click on whatever was under the pointer: swallow that one click. */
  private suppressClick(): void {
    const stop = (ev: Event) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener('click', stop, true);
    window.setTimeout(() => window.removeEventListener('click', stop, true), 0);
  }

  // ---- keyboard ----

  /** Space or Enter on a focused draggable. */
  pickUp(source: DragSource, element: HTMLElement): void {
    if (source.disabled || this.state.phase !== 'idle') return;
    this.cancelPress();
    this.begin(source, element, 'keyboard');
    const key = (e: KeyboardEvent) => {
      const forward =
        e.key === 'ArrowRight' || e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey);
      const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey);
      const drop = e.key === ' ' || e.key === 'Enter';
      if (!forward && !back && !drop && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat && drop) return;
      if (e.key === 'Escape') this.cancel();
      else if (drop) this.drop();
      else this.cycle(forward ? 1 : -1);
    };
    // A button clicks on the keyup of Space: swallow it while (and just after) dragging by key.
    const keyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') e.preventDefault();
    };
    const pointer = () => this.cancel();
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('blur', pointer);
    this.stopDrag = () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('blur', pointer);
      window.setTimeout(() => window.removeEventListener('keyup', keyUp, true), 300);
    };
  }

  private cycle(delta: 1 | -1): void {
    const order = this.order(true);
    const next = stepZone(order, this.state.overId, delta);
    if (next === null) return;
    this.setOver(next);
    const entry = this.zones.get(next)!;
    const o = entry.options();
    this.announce(this.messages.over(o.label, o.count));
    entry.element()?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  // ---- shared ----

  /** Zones in DOM order that accept the payload (plus the origin, for keyboard cycling). */
  private order(withOrigin = false): string[] {
    const { payload, originId } = this.state;
    return [...this.zones.entries()]
      .filter(
        ([id, z]) =>
          z.element() &&
          ((withOrigin && id === originId) || z.options().accepts([...payload]) || id === originId),
      )
      .sort(([, a], [, b]) =>
        a.element()!.compareDocumentPosition(b.element()!) & Node.DOCUMENT_POSITION_FOLLOWING
          ? -1
          : 1,
      )
      .map(([id]) => id);
  }

  private originOf(element: HTMLElement): string | null {
    let found: string | null = null;
    let inner: HTMLElement | null = null;
    for (const [id, z] of this.zones) {
      const el = z.element();
      if (el?.contains(element) && (!inner || inner.contains(el))) {
        found = id;
        inner = el;
      }
    }
    return found;
  }

  private label(id: string | null): string | undefined {
    return id === null ? undefined : this.zones.get(id)?.options().label;
  }

  private begin(source: DragSource, element: HTMLElement, mode: DragState['mode']): void {
    this.endFlight();
    const rect = element.getBoundingClientRect();
    this.home = { left: rect.left, top: rect.top };
    this.sourceElement = element;
    const originId = this.originOf(element);
    // Pointer and keyboard drags: other parts of the page (the warp burst) stay quiet.
    document.documentElement.setAttribute('data-dnd-active', '');
    this.set({
      phase: 'dragging',
      mode,
      itemId: source.id,
      payload: source.payload,
      label: source.label,
      preview: source.preview ?? null,
      originId,
      overId: mode === 'keyboard' ? originId : null,
      landing: [],
    });
    this.announce(
      this.messages.pickedUp(source.label, this.label(originId), source.payload.length),
    );
  }

  private setOver(overId: string | null): void {
    if (this.state.phase === 'dragging' && overId !== this.state.overId) {
      this.set({ ...this.state, overId });
    }
  }

  /** Drop on the current target; no target, or back on the origin, cancels. */
  drop(): void {
    const s = this.state;
    if (s.phase !== 'dragging') return;
    const zone = s.overId === null ? undefined : this.zones.get(s.overId)?.options();
    const payload = [...s.payload];
    if (!zone || !zone.accepts(payload)) {
      this.cancel();
      return;
    }
    const from = this.label(s.originId);
    const fly = s.mode === 'pointer' && !this.reduced && this.ghost !== null;
    this.teardown();
    this.announce(zone.describeDrop?.(s.label, from) ?? this.messages.dropped(s.label, zone.label));
    const landing = fly ? [...new Set([...payload, s.itemId!])] : [];
    this.set({ ...(fly ? s : IDLE), phase: 'idle', landing });
    zone.onDrop(payload);
    const target = () => {
      const el = this.zones.get(zone.id)?.element() ?? null;
      const item = el?.querySelector<HTMLElement>(`[data-dnd-item="${CSS_escape(s.itemId!)}"]`);
      return item ?? el;
    };
    if (fly) window.setTimeout(() => this.flyTo(target()?.getBoundingClientRect()), 0);
    else if (s.mode === 'keyboard') window.setTimeout(() => focusItem(target()), 0);
  }

  cancel(): void {
    const s = this.state;
    if (s.phase !== 'dragging') return;
    const fly = s.mode === 'pointer' && !this.reduced && this.ghost !== null;
    const from = this.label(s.originId);
    this.teardown();
    this.announce(this.messages.cancelled(s.label, from, s.payload.length));
    this.set(
      fly ? { ...s, phase: 'idle', overId: null, landing: [...s.payload, s.itemId!] } : IDLE,
    );
    if (fly) {
      const rect = this.sourceElement?.isConnected
        ? this.sourceElement.getBoundingClientRect()
        : this.home;
      this.flyTo(rect ?? undefined);
    }
  }

  /** Animates the ghost to a rect, then removes it and reveals what it stood for. */
  private flyTo(rect: { left: number; top: number } | undefined): void {
    const ghost = this.ghost;
    if (!ghost || !rect) {
      this.endFlight();
      return;
    }
    const flight = ++this.flight;
    const done = () => {
      if (flight === this.flight) this.endFlight();
    };
    ghost.setAttribute('data-flying', '');
    const to = `translate3d(${rect.left}px, ${rect.top}px, 0px)`;
    animate(ghost, { transform: [ghost.style.transform, to] }, spring.soft).then(done, done);
    window.setTimeout(done, FLIGHT_MAX_MS);
  }

  private endFlight(): void {
    this.flight++;
    if (this.state.phase === 'idle' && this.state !== IDLE) this.set(IDLE);
  }

  private teardown(): void {
    this.stopDrag?.();
    this.stopDrag = null;
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    document.documentElement.removeAttribute('data-dnd-dragging');
    document.documentElement.removeAttribute('data-dnd-active');
  }

  /** Provider unmount. */
  dispose(): void {
    this.cancelPress();
    this.teardown();
    this.state = IDLE;
  }

  private set(state: DragState): void {
    this.state = state;
    for (const l of this.listeners) l();
  }
}

const CSS_escape = (v: string): string => v.replace(/["\\]/g, '\\$&');

function focusItem(el: HTMLElement | null): void {
  el?.querySelector<HTMLElement>('[data-dnd-handle]')?.focus();
}
