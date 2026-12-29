/** Wordmark display size (px) from which the I's go thin (the pupil's light); below it they stay readable. */
export const WORDMARK_THIN_FROM_PX = 40;

/**
 * "AIROID" as live text: display face 800, both I's lighter, echoing the pupil. The I weight is
 * size-aware: 300 at 40 px and above, 450 below (at 28 px a 300 I reads as a bar next to R and O).
 * `px` is the rendered font size when the caller knows it; without it the small-size weight is used.
 */
export function Wordmark({ className = '', px }: { className?: string; px?: number }) {
  const thin = px !== undefined && px >= WORDMARK_THIN_FROM_PX;
  return (
    <span className={`wordmark ${className}`.trim()} data-weight={thin ? 'thin' : 'regular'}>
      <span className="wordmark__text">AIROID</span>
      <span className="wordmark__art" aria-hidden="true">
        A<span className="wordmark__i">I</span>RO<span className="wordmark__i">I</span>D
      </span>
    </span>
  );
}
