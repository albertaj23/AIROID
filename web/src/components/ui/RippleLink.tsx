import { useEffect, useRef } from 'react';
import { Link, type LinkProps } from 'react-router';
import { attachRipple } from './ripple';

/** A router Link (navigation unchanged) with the click ripple. Text links look comes from base `a`. */
export function RippleLink({ rippleColor, ...props }: LinkProps & { rippleColor?: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(
    () => (ref.current ? attachRipple(ref.current, { color: rippleColor }) : undefined),
    [rippleColor],
  );
  return <Link ref={ref} {...props} />;
}
