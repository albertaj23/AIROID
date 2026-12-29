/**
 * Slow ember and ink fog behind the signed-out screens (docs/design 22.3, Vanta FOG). Lazy: only
 * this file and fog*.ts may import vanta and three. The caller asks fogGate first.
 */
import {
  Camera,
  Color,
  ColorManagement,
  Mesh,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { useEffect, useRef } from 'react';
import FOG, { type VantaFog } from 'vanta/src/vanta.fog.js';
import { condemnFog } from './fogGate';

// Vanta's shader wants the token colours as written; colour management darkens and reddens them.
ColorManagement.enabled = false;

const THREE = {
  WebGLRenderer,
  Scene,
  Camera,
  Vector2,
  Vector3,
  Color,
  Mesh,
  ShaderMaterial,
  PlaneGeometry,
};

/** The first frames decide whether this device can carry the fog. */
export const SAMPLE_FRAMES = 60;
export const SLOW_FRAME_MS = 24;
/** Shader compilation makes the first frames slow everywhere. */
const WARMUP_FRAMES = 2;

function colours() {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    baseColor: v('--ink-0', '#07090d'),
    midtoneColor: v('--fog-mid', '#1a2a33'),
    highlightColor: v('--ember', '#ff7444'),
    lowlightColor: v('--phosphor', '#3ddcb4'),
  };
}

/** Starts the effect in `host`; the returned function stops it and frees its WebGL context. */
function start(host: HTMLElement): () => void {
  let effect: VantaFog;
  try {
    effect = FOG({
      el: host,
      THREE,
      ...colours(),
      blurFactor: 0.55,
      zoom: 0.8,
      speed: 0.6,
      scale: 3,
      scaleMobile: 4,
      mouseControls: false,
      touchControls: false,
      gyroControls: false,
    });
  } catch {
    condemnFog('failed');
    return () => undefined;
  }
  // destroy() forgets the renderer without releasing its context, so keep hold of it.
  const renderer = effect.renderer;
  const canvas = renderer?.domElement;
  const html = document.documentElement;
  let raf = 0;
  let stopped = false;

  const lost = () => condemnFog('lost');
  const themed = new MutationObserver(() => effect.setOptions(colours()));

  let previous = 0;
  let seen = 0;
  let total = 0;
  const sample = (now: number) => {
    if (previous && ++seen > WARMUP_FRAMES) total += now - previous;
    previous = now;
    if (seen - WARMUP_FRAMES < SAMPLE_FRAMES) raf = requestAnimationFrame(sample);
    else if (total / SAMPLE_FRAMES > SLOW_FRAME_MS) condemnFog('slow');
  };
  // Time spent hidden is not a slow frame.
  const visibility = () => (previous = 0);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    themed.disconnect();
    document.removeEventListener('visibilitychange', visibility);
    canvas?.removeEventListener('webglcontextlost', lost);
    delete html.dataset.field;
    try {
      effect.destroy();
    } catch {
      /* a half-built effect has nothing more to remove */
    }
    renderer?.dispose();
    // Forcing a context that is already lost only earns a warning.
    if (!renderer?.getContext?.().isContextLost()) renderer?.forceContextLoss();
    canvas?.remove();
  };

  // Vanta reports a shader or init failure to the console and returns without a camera.
  if (!canvas || !effect.camera) {
    stop();
    condemnFog('failed');
    return stop;
  }
  canvas.addEventListener('webglcontextlost', lost);
  themed.observe(html, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', visibility);
  // One moving background at a time: the Field's motes rest while the fog runs.
  html.dataset.field = 'off';
  raf = requestAnimationFrame(sample);
  return stop;
}

export function FogBackdrop() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stop: (() => void) | undefined;
    // A tick later, so a mount that is undone at once (strict mode) never makes a context.
    const timer = window.setTimeout(() => {
      if (host.current) stop = start(host.current);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      stop?.();
    };
  }, []);
  return (
    <div className="fog" data-testid="fog" aria-hidden="true">
      <div ref={host} className="fog__canvas" />
      <div className="fog__scrim" />
    </div>
  );
}
