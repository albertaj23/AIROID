// The decorative layers (the Field and the command pulses), fetched after first paint so they do
// not weigh on the initial bundle (docs/design 12). Decoration only: a chunk that fails to load
// leaves the plain ground, with no error and nothing to retry.
import { useEffect, useState, type ComponentType } from 'react';

async function load(): Promise<ComponentType[]> {
  const [field, pulses] = await Promise.all([import('./AmbientField'), import('./PulseLayer')]);
  return [field.AmbientField, pulses.PulseLayer];
}

export function Decor() {
  const [layers, setLayers] = useState<ComponentType[]>([]);
  useEffect(() => {
    let live = true;
    load().then(
      (next) => live && setLayers(next),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return layers.map((Layer, i) => <Layer key={i} />);
}
