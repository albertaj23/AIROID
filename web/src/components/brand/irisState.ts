// The Iris's visual state as a pure function of app state (docs/design/AIROID_DESIGN.md 6.3, 6.4).
// No timers and no DOM here: the component re-evaluates it when an input changes or a window ends.

export type IrisSync = 'online' | 'connecting' | 'reconnecting' | 'offline' | 'unauthenticated';
export type IrisRingColor = 'gradient' | 'saffron' | 'fog' | 'rose';

export interface IrisInput {
  sync: IrisSync;
  /** A "Resynced" notice is up (restart or missed updates). */
  notice?: 'restart' | 'gap';
  onlineCount: number;
  lastCommand?: { result: 'ok' | 'fail'; at: number };
  passwordActive: boolean;
  reducedMotion: boolean;
  now: number;
}

export interface IrisVisual {
  /** 'gradient' is the ember to phosphor ring; the others are flat state colours. */
  ringColor: IrisRingColor;
  /** Seconds per turn of the iris ring, or null when it stands still. */
  ringSpinSeconds: number | null;
  /** The ring "breathes" (scale 0.94 to 1.0, 1.6 s). */
  breathing: boolean;
  /** 1 = full colour; 0.15 = desaturated. */
  saturation: number;
  lids: 'open' | 'half' | 'closed';
  pupilPulse: 'dilate' | 'contract' | null;
  /** Dots on the orbit: online devices, at most MAX_SATELLITES. */
  satellites: number;
  /** Soft phosphor glow around the mark. */
  glow: boolean;
  /** A "Resynced" notice asks for one blink plus a ring wave (the component plays it once). */
  noticeBlink: boolean;
}

export const MAX_SATELLITES = 12;
/** Pupil pulse window, and how long the ring stays rose after a failed command. */
export const PULSE_MS = 400;
export const FAIL_FLASH_MS = 600;
export const RING_SPIN_LIVE_S = 40;
export const RING_SPIN_HOVER_S = 4;
export const ORBIT_SPIN_S = 90;

export function irisState(i: IrisInput): IrisVisual {
  const live = i.sync === 'online';
  const connecting = i.sync === 'connecting' || i.sync === 'reconnecting';
  const down = !live && !connecting; // offline or signed out

  let ringColor: IrisRingColor = live ? 'gradient' : connecting ? 'saffron' : 'fog';
  let lids: IrisVisual['lids'] = down ? 'half' : 'open';
  if (i.passwordActive) lids = 'closed';

  let pupilPulse: IrisVisual['pupilPulse'] = null;
  const cmd = i.lastCommand;
  if (cmd) {
    const age = i.now - cmd.at;
    if (age >= 0 && age < PULSE_MS && !i.reducedMotion) {
      pupilPulse = cmd.result === 'ok' ? 'dilate' : 'contract';
    }
    // The flash is a colour, so it stays under reduced motion too (it ends on its own, no repeat).
    if (cmd.result === 'fail' && age >= 0 && age < FAIL_FLASH_MS) ringColor = 'rose';
  }

  const still = i.reducedMotion;
  return {
    ringColor,
    ringSpinSeconds: live && !still ? RING_SPIN_LIVE_S : null,
    breathing: connecting && !still,
    saturation: down ? 0.15 : 1,
    lids,
    pupilPulse,
    satellites:
      live || connecting ? Math.min(Math.max(0, Math.floor(i.onlineCount)), MAX_SATELLITES) : 0,
    glow: live,
    noticeBlink: i.notice !== undefined && !still,
  };
}
