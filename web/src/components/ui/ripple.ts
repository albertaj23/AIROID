// Click ripple (§20.4). DOM API only: no React state per ripple, pointer only (keyboard activation
// fires no pointerdown), clipped to the element's box by a wrapper span.
import '../../styles/effects.css';

export interface RippleOptions {
  /** CSS colour of the ripple; default is --ember at 28 %. */
  color?: string;
}

/** Longer than the 600 ms animation: removes a ripple whose animationend never fires. */
export const RIPPLE_FALLBACK_MS = 900;

/** The in-app Motion preference and the OS setting both end up on <html> (lib/theme). */
const motionOff = () => document.documentElement.classList.contains('motion-reduced');

export function spawnRipple(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  options: RippleOptions = {},
): void {
  if (motionOff()) return;
  const rect = el.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  let clip = el.querySelector<HTMLElement>(':scope > .ripple-clip');
  if (!clip) {
    clip = document.createElement('span');
    clip.className = 'ripple-clip';
    clip.setAttribute('aria-hidden', 'true');
    el.setAttribute('data-ripple', '');
    el.appendChild(clip);
  }
  const dot = document.createElement('span');
  dot.className = 'ripple-fx';
  dot.style.width = `${size}px`;
  dot.style.height = `${size}px`;
  dot.style.left = `${clientX - rect.left - size / 2}px`;
  dot.style.top = `${clientY - rect.top - size / 2}px`;
  if (options.color) dot.style.setProperty('--ripple-color', options.color);
  clip.appendChild(dot);
  const host = clip;
  const done = () => {
    clearTimeout(timer);
    dot.remove();
    if (!host.firstChild) host.remove();
  };
  const timer = setTimeout(done, RIPPLE_FALLBACK_MS);
  dot.addEventListener('animationend', done, { once: true });
}

const primary = (e: PointerEvent) => e.button === 0;

/** Ripple on one element. Returns the function that detaches it. */
export function attachRipple(el: HTMLElement, options?: RippleOptions): () => void {
  const onDown = (e: PointerEvent) => {
    if (primary(e)) spawnRipple(el, e.clientX, e.clientY, options);
  };
  el.addEventListener('pointerdown', onDown);
  return () => el.removeEventListener('pointerdown', onDown);
}

/** One delegated listener for every element matching `selector` (the CSS-styled buttons). */
export function delegateRipples(
  selector = '.btn, .btn-primary',
  options?: RippleOptions,
): () => void {
  const onDown = (e: PointerEvent) => {
    if (!primary(e) || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>(selector);
    if (!el || (el as HTMLButtonElement).disabled) return;
    spawnRipple(el, e.clientX, e.clientY, options);
  };
  document.addEventListener('pointerdown', onDown);
  return () => document.removeEventListener('pointerdown', onDown);
}
