// The empty slot that opens in a cluster while devices are dragged over it (20.1). Decoration: the
// drag engine's live region already says where the drop would go.
import { m } from 'motion/react';
import { spring } from '../../lib/motionTokens';

export function LandingSlot({ name, more }: { name: string; more: number }) {
  return (
    <m.li
      className="stage__slot stage__slot--landing"
      layout="position"
      initial={false}
      transition={{ layout: spring.snappy }}
      aria-hidden="true"
      data-landing-slot=""
    >
      <span className="stage__landing" data-stack={more > 0 || undefined}>
        <span className="stage__landing-obj">{more > 0 && <span>+{more}</span>}</span>
        <span className="stage__landing-name">{name}</span>
        <span className="stage__state">&nbsp;</span>
      </span>
    </m.li>
  );
}
