// Dev-only /design sections for the effects primitives (components/ui, design §20).
import { BorderBeam } from '../components/ui/BorderBeam';
import { NavButton } from '../components/ui/NavButton';
import { RippleLink } from '../components/ui/RippleLink';
import { RippleRings } from '../components/ui/RippleRings';
import { WarpBurst } from '../components/ui/WarpBurst';
import { useWarpBurst } from '../components/ui/useWarpBurst';
import '../styles/effects.css';

export function EffectsGallery() {
  const warp = useWarpBurst({ throttled: false, durationMs: 2400 });
  return (
    <>
      <section className="gallery__section" aria-labelledby="g-navbutton">
        <h2 id="g-navbutton">NavButton</h2>
        <p className="gallery__note">Sample. Hover or focus: the ember dot fills the pill.</p>
        <div className="gallery__row">
          <NavButton to="/design">Sample destination</NavButton>
          <NavButton to="/design" size="sm">
            Small
          </NavButton>
          <NavButton>As a button</NavButton>
        </div>
      </section>

      <section className="gallery__section" aria-labelledby="g-ripple">
        <h2 id="g-ripple">Ripple link and button ripple</h2>
        <p>
          A <RippleLink to="/design">sample text link</RippleLink> and a button with the delegated
          ripple:
        </p>
        <button type="button" className="btn">
          Sample button
        </button>
      </section>

      <section className="gallery__section" aria-labelledby="g-beam">
        <h2 id="g-beam">Border Beam</h2>
        <div className="panel beam-host">
          <BorderBeam />
          Sample: a container with a running action.
        </div>
      </section>

      <section className="gallery__section" aria-labelledby="g-rings">
        <h2 id="g-rings">Ripple rings</h2>
        <div className="rings-host gallery__rings">
          <RippleRings count={5} size={80} step={40} />
          <span>Sample: waiting</span>
        </div>
      </section>

      <section className="gallery__section" aria-labelledby="g-warp">
        <h2 id="g-warp">Warp burst</h2>
        <button type="button" className="btn" onClick={warp.play}>
          Play burst
        </button>
        <div className="panel warp-host gallery__warp">
          <WarpBurst burst={warp.burst} />
          Sample: contained burst. Reduced motion and Calm field keep it off.
        </div>
      </section>
    </>
  );
}
