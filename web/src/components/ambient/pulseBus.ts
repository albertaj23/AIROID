// The Pulse (docs/design/AIROID_DESIGN.md 7.4): a light that travels from the Iris to the Object of
// the device a command was sent to. `useCapabilityCommand` calls `send` when a command leaves and
// `resolve` when it settles; `PulseLayer` draws it. The Pulse never signals success.

export interface PulseSend {
  from: DOMRect;
  to: DOMRect;
  commandId: string;
}
export type PulseResult = 'ok' | 'fail';
export type PulseEvent =
  ({ kind: 'send' } & PulseSend) | { kind: 'resolve'; commandId: string; result: PulseResult };

type Listener = (e: PulseEvent) => void;
const listeners = new Set<Listener>();
const publish = (e: PulseEvent) => listeners.forEach((l) => l(e));

/** Where the dot starts when the Iris is not on screen (same fallback as the Field's ripples). */
const FALLBACK_ORIGIN = { x: 40, y: 40 };

const visible = (r: DOMRect) =>
  r.width > 0 &&
  r.height > 0 &&
  r.bottom > 0 &&
  r.right > 0 &&
  r.top < window.innerHeight &&
  r.left < window.innerWidth;

/** The on-screen target for a device: its Object (topmost wins), else its Dock chip, else none. */
export function findPulseTarget(deviceId: string): DOMRect | undefined {
  const sel = (attr: string) =>
    Array.from(document.querySelectorAll(`[${attr}="${deviceId.replace(/"/g, '\\"')}"]`));
  const candidates = [...sel('data-object-id').reverse(), ...sel('data-dock-chip')];
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    if (visible(r)) return r;
  }
  return undefined;
}

function originRect(): DOMRect {
  const iris = document.querySelector('[data-iris-anchor]');
  const r = iris?.getBoundingClientRect();
  if (r && r.width > 0) return r;
  const { x, y } = FALLBACK_ORIGIN;
  return { x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0, toJSON: () => ({}) };
}

export const pulseBus = {
  send(p: PulseSend): void {
    publish({ kind: 'send', ...p });
  },
  resolve(commandId: string, result: PulseResult): void {
    publish({ kind: 'resolve', commandId, result });
  },
  /** Finds the Iris and the device's on-screen Object or chip; does nothing when neither is shown. */
  sendToDevice(deviceId: string, commandId: string): boolean {
    if (typeof document === 'undefined') return false;
    const to = findPulseTarget(deviceId);
    if (!to) return false;
    pulseBus.send({ from: originRect(), to, commandId });
    return true;
  },
  subscribe(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
