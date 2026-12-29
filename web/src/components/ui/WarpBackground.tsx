// The perspective tunnel (§20.2): four grid planes with travelling beams, transform-only CSS
// animation. Colours and delays are deterministic per beam. Mount it only while a burst plays
// (see WarpBurst).
import '../../styles/effects.css';
import { beamsFor, MAX_BEAMS, PLANES } from './warpBeams';

export default function WarpBackground({
  beamsPerSide = MAX_BEAMS,
  beamSize = 5,
  beamDuration = 2.4,
}: {
  beamsPerSide?: number;
  /** Grid cell and beam width, percent of the plane. */
  beamSize?: number;
  beamDuration?: number;
}) {
  const vars = {
    '--warp-cell': `${beamSize}%`,
    '--warp-duration': `${beamDuration}s`,
  } as React.CSSProperties;
  return (
    <div className="warp__stage" style={vars}>
      {PLANES.map((side, p) => (
        <div key={side} className={`warp__plane warp__plane--${side}`}>
          {beamsFor(p, beamsPerSide, beamSize).map((b, i) => (
            <span
              key={i}
              className="warp__beam"
              style={
                {
                  '--x': `${b.x}%`,
                  '--c': b.color,
                  '--delay': `${b.delay}s`,
                  '--ratio': b.ratio,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      ))}
    </div>
  );
}
