import type { ScalarValue, StateMap } from '@nexus/contracts';
import type { UiDevice } from '../../api/tolerant';

export type ObjectSize = 'dock' | 'card' | 'stage' | 'focus';

/** Rendered edge length of each size, in CSS pixels (8.1). */
export const SIZE_PX: Record<ObjectSize, number> = { dock: 40, card: 96, stage: 160, focus: 280 };

export interface ObjectProps {
  /** Reported state, status and capabilities, straight from the store. */
  device: UiDevice;
  /** Desired values not yet confirmed; defaults to `device.state.desired`. */
  pendingDesired?: StateMap;
  size?: ObjectSize;
  /** True only in the Focus sheet: the Object is also a control (8.4). */
  interactive?: boolean;
  /**
   * Called once when a drag, tap or key press finishes (never while it is in progress). The parent
   * sends the real command; the Object only shows the desired value as a ghost meanwhile.
   */
  onCommand?: (capability: string, value: ScalarValue) => void;
}

/** Edge length of the shared viewBox. */
export const VIEW = 120;
