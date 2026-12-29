// May the fog run here? (docs/design 22.3). This file holds no Vanta or three import, so asking
// costs nothing: when the answer is no, the fog chunk is never downloaded.
import { useSyncExternalStore } from 'react';
import { useMotionPreference } from '../../lib/themeCore';

const QUERIES = [
  '(prefers-reduced-motion: reduce)',
  '(prefers-contrast: more)',
  '(forced-colors: active)',
];
/** Devices with this many logical cores or fewer keep the Field. */
const SLOW_CORES = 4;

/** Set for the rest of the page once the fog has proved too slow or lost its context. */
let condemned: 'slow' | 'lost' | 'failed' | null = null;
let webgl: boolean | undefined;
const listeners = new Set<() => void>();

export function condemnFog(reason: NonNullable<typeof condemned>): void {
  condemned = reason;
  listeners.forEach((l) => l());
}

/** Tests only: forgets what an earlier mount learnt. */
export function resetFogGate(): void {
  condemned = null;
  webgl = undefined;
}

/** Asked once, and the probe's context is given straight back. */
function hasWebGL(): boolean {
  if (webgl !== undefined) return webgl;
  try {
    if (typeof window.WebGLRenderingContext === 'undefined') return (webgl = false);
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return (webgl = !!gl);
  } catch {
    return (webgl = false);
  }
}

interface SaveData extends EventTarget {
  saveData?: boolean;
}
const connection = () => (navigator as Navigator & { connection?: SaveData }).connection;

function media(query: string): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const queries = QUERIES.map(media);
  queries.forEach((q) => q?.addEventListener?.('change', listener));
  connection()?.addEventListener?.('change', listener);
  return () => {
    listeners.delete(listener);
    queries.forEach((q) => q?.removeEventListener?.('change', listener));
    connection()?.removeEventListener?.('change', listener);
  };
}

function environmentAllows(): boolean {
  if (condemned) return false;
  if (QUERIES.some((q) => media(q)?.matches ?? true)) return false;
  if (connection()?.saveData) return false;
  if ((navigator.hardwareConcurrency || SLOW_CORES + 1) <= SLOW_CORES) return false;
  return hasWebGL();
}

export function useFogAllowed(): boolean {
  const { reduced, calmField } = useMotionPreference();
  const environment = useSyncExternalStore(
    subscribe,
    () => (reduced || calmField ? false : environmentAllows()),
    () => false,
  );
  return environment && !reduced && !calmField;
}
