// Vanta ships no types. Only the fog effect is used (components/ambient/FogBackdrop.tsx).
declare module 'vanta/src/vanta.fog.js' {
  import type { Camera, Scene, WebGLRenderer } from 'three';

  export interface VantaFog {
    renderer?: WebGLRenderer;
    scene?: Scene;
    camera?: Camera;
    setOptions(options: Record<string, unknown>): void;
    destroy(): void;
  }

  export default function FOG(options: Record<string, unknown>): VantaFog;
}
