// The shared SVG root of every Object (8.1, 8.2): accessible name, status treatment, pending
// caption and the data attributes the Field and tests rely on.
import type { ReactNode, Ref, SVGAttributes } from 'react';
import type { UiDevice } from '../../api/tolerant';
import { describe } from './describe';
import type { StateMap } from './objectState';
import { SIZE_PX, VIEW, type ObjectSize } from './types';
import './objects.css';

interface FrameProps {
  device: UiDevice;
  pendingDesired?: StateMap;
  size: ObjectSize;
  pending: boolean;
  /** Present for Objects with a loop: whether it is running right now. */
  loop?: boolean;
  interactive: boolean;
  ref?: Ref<SVGSVGElement>;
  /** Handlers from `useObjectControl` (empty when not interactive). */
  controls?: SVGAttributes<SVGSVGElement>;
  children: ReactNode;
}

export function ObjectFrame({
  device,
  pendingDesired,
  size,
  pending,
  loop,
  interactive,
  ref,
  controls,
  children,
}: FrameProps) {
  const px = SIZE_PX[size];
  return (
    <svg
      ref={ref}
      role="img"
      aria-label={describe(device, pendingDesired)}
      data-object-id={device.id}
      data-object-type={device.type}
      data-status={device.status}
      data-size={size}
      data-pending={pending ? 'true' : undefined}
      data-interactive={interactive ? 'true' : undefined}
      data-loop={loop === undefined ? undefined : loop ? 'running' : 'idle'}
      className="obj"
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      width={px}
      height={px}
      focusable={controls?.tabIndex === 0 ? 'true' : 'false'}
      {...controls}
    >
      {device.status === 'unknown' && (
        <rect
          className="obj__unknown"
          x="4"
          y="4"
          width="112"
          height="112"
          rx="20"
          aria-hidden="true"
        />
      )}
      <g className="obj__body">{children}</g>
      {pending && size !== 'dock' && (
        <text className="obj__sending" x="60" y="117" textAnchor="middle">
          Sending…
        </text>
      )}
    </svg>
  );
}
