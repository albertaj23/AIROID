/* eslint-disable react-refresh/only-export-components -- hooks and the provider live together by design */
// Lets other components talk to the Iris without importing it: password fields report that they
// are active ("I'm not looking"), username fields report the caret, and the setup screen asks for
// the first-run celebration. Works without a provider (a shared default controller).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';

export class IrisController {
  private passwords = new Set<string>();
  private caret: number | null = null;
  private listeners = new Set<() => void>();
  /** Set by the mounted Iris. */
  private celebrateHandler: (() => void) | null = null;
  setCelebrate(fn: (() => void) | null): void {
    this.celebrateHandler = fn;
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private emit(): void {
    this.listeners.forEach((l) => l());
  }
  passwordActive = (): boolean => this.passwords.size > 0;
  setPassword(id: string, active: boolean): void {
    const had = this.passwords.has(id);
    if (active === had) return;
    if (active) this.passwords.add(id);
    else this.passwords.delete(id);
    this.emit();
  }
  /** Caret position across the field, -1 (start) to 1 (end), or null when no field is followed. */
  getCaret = (): number | null => this.caret;
  setCaret(x: number | null): void {
    if (x === this.caret) return;
    this.caret = x;
    this.emit();
  }
  celebrate = (): void => this.celebrateHandler?.();
}

const defaultController = new IrisController();
const Ctx = createContext<IrisController>(defaultController);

export function IrisProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new IrisController());
  return <Ctx.Provider value={controller}>{children}</Ctx.Provider>;
}

export function useIrisController(): IrisController {
  return useContext(Ctx);
}

/** `celebrate()` plays the first-run sequence once (UI2-08 calls it when setup succeeds). */
export function useIris(): { celebrate: () => void } {
  const c = useContext(Ctx);
  return useMemo(() => ({ celebrate: c.celebrate }), [c]);
}

export function usePasswordActive(): boolean {
  const c = useContext(Ctx);
  return useSyncExternalStore(c.subscribe, c.passwordActive, () => false);
}

export function useCaretValue(): number | null {
  const c = useContext(Ctx);
  return useSyncExternalStore(c.subscribe, c.getCaret, () => null);
}

/**
 * For a password input: spread the result on it. The Iris closes its lids while the field is
 * focused and holds input, and reopens on blur.
 */
export function usePasswordPrivacy() {
  const c = useContext(Ctx);
  const id = useId();
  const state = useRef({ focused: false, filled: false });
  const sync = useCallback(() => {
    c.setPassword(id, state.current.focused && state.current.filled);
  }, [c, id]);
  useEffect(() => () => c.setPassword(id, false), [c, id]);
  return useMemo(
    () => ({
      onFocus: (e: { currentTarget: { value: string } }) => {
        state.current.focused = true;
        state.current.filled = e.currentTarget.value.length > 0;
        sync();
      },
      onBlur: () => {
        state.current.focused = false;
        sync();
      },
      onInput: (e: { currentTarget: { value: string } }) => {
        state.current.filled = e.currentTarget.value.length > 0;
        sync();
      },
    }),
    [sync],
  );
}

/** Optional: the pupil follows the caret in a text input (horizontal offset = caret / width). */
export function useCaretGaze(inputRef: RefObject<HTMLInputElement | null>): void {
  const c = useContext(Ctx);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const update = () => {
      const len = el.value.length;
      const pos = el.selectionStart ?? len;
      c.setCaret(len === 0 ? 0 : (pos / len) * 2 - 1);
    };
    const off = () => c.setCaret(null);
    const events = ['focus', 'input', 'keyup', 'click', 'select'] as const;
    events.forEach((e) => el.addEventListener(e, update));
    el.addEventListener('blur', off);
    return () => {
      events.forEach((e) => el.removeEventListener(e, update));
      el.removeEventListener('blur', off);
      c.setCaret(null);
    };
  }, [c, inputRef]);
}
