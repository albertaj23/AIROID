// Dev-only: SlideToConfirm tones and outcomes, and the value slider looks (design 21).
import { useState } from 'react';
import { SlideToConfirm } from '../components/ui/SlideToConfirm';

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function SlideGallery() {
  const [runs, setRuns] = useState(0);
  const ok = async () => {
    await wait(900);
    setRuns((n) => n + 1);
  };
  return (
    <section className="gallery__section" aria-labelledby="g-slide">
      <h2 id="g-slide">Slide to confirm</h2>
      <p className="muted small">Samples only, nothing is sent. Confirmed {runs} times.</p>
      <div className="gallery__slides">
        <SlideToConfirm label="Slide to send" onConfirm={ok} successLabel="Sent" />
        <SlideToConfirm label="Slide to unlock" tone="unlock" onConfirm={ok} />
        <SlideToConfirm label="Slide to delete" tone="danger" onConfirm={ok} />
        <SlideToConfirm
          label="Slide to fail"
          tone="danger"
          onConfirm={async () => {
            await wait(900);
            throw new Error('The hub said no');
          }}
        />
      </div>
    </section>
  );
}
