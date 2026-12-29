// AIROID-owned feature tour (written from scratch for Nexus; no Watermelon code, see README).
// An in-page card (never an overlay, so it cannot cover controls): it offers a short tour on
// first use; each step outlines one element and explains it. Keyboard: buttons in order, Escape
// ends the tour. Finishing or dismissing it is remembered in localStorage.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';

export interface TourStep {
  /** CSS selector of the element to point at; a missing target simply isn't outlined. */
  target: string;
  title: string;
  body: string;
}

function done(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'done';
  } catch {
    return false;
  }
}

export function FeatureTour({
  steps,
  storageKey,
  title = 'New here? Take a quick tour',
}: {
  steps: readonly TourStep[];
  storageKey: string;
  title?: string;
}) {
  const [hidden, setHidden] = useState(() => done(storageKey));
  const [step, setStep] = useState<number | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const current = step === null ? undefined : steps[step];

  useEffect(() => {
    if (!current) return;
    const el = document.querySelector(current.target);
    el?.classList.add('tour-target');
    el?.scrollIntoView?.({ block: 'nearest' });
    headingRef.current?.focus();
    return () => el?.classList.remove('tour-target');
  }, [current]);

  if (hidden || steps.length === 0) return null;

  const finish = () => {
    try {
      window.localStorage.setItem(storageKey, 'done');
    } catch {
      /* storage blocked: hide for this page only */
    }
    setStep(null);
    setHidden(true);
  };

  return (
    <section
      className="tour"
      aria-label="Feature tour"
      onKeyDown={(e) => {
        if (e.key === 'Escape') finish();
      }}
    >
      <span className="tour__icon" aria-hidden="true">
        <Icon name={current ? 'compass' : 'sparkle'} />
      </span>
      <div className="tour__body">
        {current && step !== null ? (
          <>
            <p className="tour__step">
              Step {step + 1} of {steps.length}
            </p>
            <h2 ref={headingRef} tabIndex={-1}>
              {current.title}
            </h2>
            <p>{current.body}</p>
            <div className="actions">
              {step > 0 && (
                <button type="button" onClick={() => setStep(step - 1)}>
                  Back
                </button>
              )}
              {step < steps.length - 1 ? (
                <button type="button" className="btn-primary" onClick={() => setStep(step + 1)}>
                  Next
                </button>
              ) : (
                <button type="button" className="btn-primary" onClick={finish}>
                  Done
                </button>
              )}
              {step < steps.length - 1 && (
                <button type="button" onClick={finish}>
                  End tour
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <h2>{title}</h2>
            <p className="muted">
              {steps.length} short steps. You can stop at any time with Escape.
            </p>
            <div className="actions">
              <button type="button" className="btn-primary" onClick={() => setStep(0)}>
                Start the tour
              </button>
              <button type="button" onClick={finish}>
                No thanks
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
