// The auth scene's choreography, "First light" (docs/design 22.3): GSAP core, DrawSVG and Flip.
// Nothing painted is ever hidden: the ghost drawing stays put while a light traces it, headline
// words only rise part of the way behind their mask, and the card moves but never fades. Every
// timeline is forced to its end by a timer, because a background tab stops animation frames.
import { gsap } from 'gsap';
import { DrawSVGPlugin } from 'gsap/DrawSVGPlugin';
import { Flip } from 'gsap/Flip';

gsap.registerPlugin(DrawSVGPlugin, Flip);

export { gsap };

/** Total length of the arrival; the design's ceiling for any entrance. */
export const ARRIVE_MS = 900;
export const RESHAPE_MS = 520;
/** How far a word sits below its line before it rises: most of it is still readable. */
const WORD_DROP = 42;

function finishBy(animation: { progress: (p: number) => unknown }, ms: number): void {
  window.setTimeout(() => animation.progress(1), ms);
}

export function raiseWords(root: Element): void {
  const words = root.querySelectorAll('[data-word]');
  if (words.length === 0) return;
  const t = gsap.fromTo(
    words,
    { yPercent: WORD_DROP },
    { yPercent: 0, duration: 0.5, ease: 'power3.out', stagger: 0.06, clearProps: 'transform' },
  );
  finishBy(t, ARRIVE_MS);
}

/** A light runs once over every line of the drawing, then settles back into the ghost. */
function trace(root: Element, timeline: gsap.core.Timeline, step: number, length: number): void {
  root.querySelectorAll('[data-trace]').forEach((group, i) => {
    const lines = group.querySelectorAll('path, circle, ellipse, rect');
    const at = i * step;
    timeline
      .set(group, { opacity: 1 }, at)
      .fromTo(
        lines,
        { drawSVG: '0%' },
        { drawSVG: '100%', duration: length, ease: 'power1.inOut' },
        at,
      )
      .to(group, { opacity: 0, duration: 0.2, ease: 'none' }, at + length);
  });
}

export function arrive(root: Element, card: Element | null): void {
  const timeline = gsap.timeline();
  trace(root, timeline, 0.08, 0.38);
  // A card the person is already working in stays where it is.
  if (card && !card.contains(document.activeElement))
    timeline.fromTo(
      card,
      { y: 16 },
      { y: 0, duration: 0.55, ease: 'power3.out', clearProps: 'transform' },
      0,
    );
  finishBy(timeline, ARRIVE_MS);
  raiseWords(root);
}

/** Success: the whole room is traced at once, inside the 450 ms the page waits. */
export function bloom(root: Element): void {
  const timeline = gsap.timeline();
  trace(root, timeline, 0.03, 0.26);
  finishBy(timeline, 450);
}

export type CardState = ReturnType<typeof Flip.getState>;

export function captureCard(card: Element): CardState {
  return Flip.getState(card);
}

/** The card glides from its last size and place to the new one. */
export function reshapeCard(from: CardState, card: HTMLElement, done: () => void): void {
  const finish = () => {
    gsap.set(card, { clearProps: 'width,height,transform' });
    done();
  };
  const timeline = Flip.from(from, {
    targets: card,
    duration: RESHAPE_MS / 1000,
    ease: 'power2.inOut',
    onComplete: finish,
  });
  finishBy(timeline, RESHAPE_MS + 100);
}
