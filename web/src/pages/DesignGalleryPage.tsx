// Dev-only gallery of every device Object in every state (UI2-05, docs/design/AIROID_DESIGN.md 8, 14).
// All devices here are SAMPLES built in this file, never real data. Not part of the production
// route table: AppRoutes mounts it only under `import.meta.env.DEV` (see the UI2-05 ledger note).
import type { ScalarValue } from '@nexus/contracts';
import { useState } from 'react';
import type { UiDevice } from '../api/tolerant';
import {
  sampleDevice,
  type SampleType,
  type State,
  type Status,
} from '../components/objects/sampleDevices';
import { DeviceObject } from '../components/objects/DeviceObject';
import { SIZE_PX, type ObjectSize } from '../components/objects/types';
import { useTheme } from '../lib/themeCore';
import { EffectsGallery } from './EffectsGallery';
import { SlideGallery } from './SlideGallery';
import { PowerToggleGallery } from '../components/ui/PowerToggleGallery';

interface Row {
  label: string;
  device: UiDevice;
}

function rowsFor(type: SampleType, on: State, off: State, pendingDesired: State): Row[] {
  const mk = (id: string, r: State, s: Status = 'online', d: State = {}) =>
    sampleDevice(type, id, r, s, d);
  return [
    { label: 'On', device: mk(`${type}-on`, on) },
    { label: 'Off', device: mk(`${type}-off`, off) },
    { label: 'Offline', device: mk(`${type}-offline`, on, 'offline') },
    { label: 'Unknown', device: mk(`${type}-unknown`, on, 'unknown') },
    { label: 'Pending', device: mk(`${type}-pending`, on, 'online', pendingDesired) },
  ];
}

const GALLERY: { title: string; type: SampleType; rows: Row[] }[] = [
  {
    title: 'Light',
    type: 'light',
    rows: [
      ...rowsFor(
        'light',
        { power: true, brightness: 70, color_temp: 3000 },
        { power: false, brightness: 70, color_temp: 3000 },
        { brightness: 100 },
      ),
      {
        label: 'On, dim, cool',
        device: sampleDevice('light', 'light-dim', {
          power: true,
          brightness: 20,
          color_temp: 6000,
        }),
      },
    ],
  },
  {
    title: 'Plug / switch',
    type: 'plug',
    rows: [
      ...rowsFor(
        'plug',
        { power: true, power_w: 1180 },
        { power: false, power_w: 0 },
        { power: false },
      ),
      {
        label: 'On, 2,000 W+',
        device: sampleDevice('plug', 'plug-max', { power: true, power_w: 2400 }),
      },
      {
        label: 'On, no draw',
        device: sampleDevice('plug', 'plug-idle', { power: true, power_w: 0 }),
      },
    ],
  },
  {
    title: 'Thermostat',
    type: 'thermostat',
    rows: [
      ...rowsFor(
        'thermostat',
        { target_c: 21, current_c: 19, mode: 'heat' },
        { target_c: 21, current_c: 19, mode: 'off' },
        { target_c: 24 },
      ),
      {
        label: 'Eco',
        device: sampleDevice('thermostat', 'thermo-eco', {
          target_c: 18,
          current_c: 20.5,
          mode: 'eco',
        }),
      },
    ],
  },
  {
    title: 'Sensor',
    type: 'sensor',
    rows: [
      {
        label: 'Online',
        device: sampleDevice('sensor', 'sensor-on', { temperature_c: 21.4, humidity_pct: 45 }),
      },
      {
        label: 'Cold and humid',
        device: sampleDevice('sensor', 'sensor-cold', { temperature_c: -4, humidity_pct: 88 }),
      },
      {
        label: 'Offline',
        device: sampleDevice(
          'sensor',
          'sensor-offline',
          { temperature_c: 21.4, humidity_pct: 45 },
          'offline',
        ),
      },
      {
        label: 'Unknown',
        device: sampleDevice(
          'sensor',
          'sensor-unknown',
          { temperature_c: 21.4, humidity_pct: 45 },
          'unknown',
        ),
      },
    ],
  },
  {
    title: 'Speaker',
    type: 'speaker',
    rows: [
      ...rowsFor(
        'speaker',
        { power: true, volume: 40, muted: false },
        { power: false, volume: 40, muted: false },
        { volume: 90 },
      ),
      {
        label: 'Muted',
        device: sampleDevice('speaker', 'spk-muted', { power: true, volume: 40, muted: true }),
      },
      {
        label: 'Loud',
        device: sampleDevice('speaker', 'spk-loud', { power: true, volume: 85, muted: false }),
      },
    ],
  },
  {
    title: 'Generic (and unknown types)',
    type: 'generic',
    rows: [
      ...rowsFor(
        'generic',
        { level: 62, label: 'door' },
        { level: 0, label: 'idle' },
        { level: 80 },
      ),
    ],
  },
];

const SIZES: ObjectSize[] = ['dock', 'card', 'stage', 'focus'];

function Interactive() {
  const [log, setLog] = useState('No command yet');
  const [devs, setDevs] = useState<UiDevice[]>(() => [
    sampleDevice('light', 'live-light', { power: true, brightness: 60, color_temp: 3000 }),
    sampleDevice('plug', 'live-plug', { power: true, power_w: 900 }),
    sampleDevice('thermostat', 'live-thermo', { target_c: 21, current_c: 19, mode: 'heat' }),
    sampleDevice('speaker', 'live-speaker', { power: true, volume: 40, muted: false }),
  ]);
  const apply = (id: string) => (capability: string, value: ScalarValue) => {
    setLog(`Sample command: ${capability} = ${String(value)} (applied to the sample only)`);
    setDevs((all) =>
      all.map((d) =>
        d.id === id && d.state
          ? { ...d, state: { ...d.state, reported: { ...d.state.reported, [capability]: value } } }
          : d,
      ),
    );
  };
  return (
    <section className="gallery__section" aria-labelledby="g-interactive">
      <h2 id="g-interactive">Interactive (Focus)</h2>
      <p className="gallery__note">
        Sample devices. Drag, tap or use arrow keys and Enter; the command is sent on release and
        the sample applies it at once. {log}
      </p>
      <div className="gallery__row">
        {devs.map((d) => (
          <figure key={d.id} className="gallery__cell">
            <DeviceObject device={d} size="focus" interactive onCommand={apply(d.id)} />
            <figcaption>Sample · {d.type}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

export function DesignGalleryPage() {
  const [size, setSize] = useState<ObjectSize>('stage');
  const { themeName, setTheme } = useTheme();
  return (
    <main className="gallery">
      <header className="gallery__head">
        <h1>Device Objects</h1>
        <p className="gallery__note">
          Development gallery. Every device shown here is a <strong>Sample</strong> built in code,
          not real data.
        </p>
        <div className="gallery__controls">
          <fieldset>
            <legend>Size</legend>
            {SIZES.map((s) => (
              <label key={s}>
                <input
                  type="radio"
                  name="g-size"
                  checked={size === s}
                  onChange={() => setSize(s)}
                />{' '}
                {s} ({SIZE_PX[s]} px)
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Theme</legend>
            <label>
              <input
                type="radio"
                name="g-theme"
                checked={themeName === 'night'}
                onChange={() => setTheme('night')}
              />{' '}
              Night
            </label>
            <label>
              <input
                type="radio"
                name="g-theme"
                checked={themeName === 'daylight'}
                onChange={() => setTheme('daylight')}
              />{' '}
              Daylight
            </label>
          </fieldset>
        </div>
      </header>

      {GALLERY.map((g) => (
        <section
          key={g.type}
          className="gallery__section"
          aria-labelledby={`g-${g.type}`}
          data-gallery-type={g.type}
        >
          <h2 id={`g-${g.type}`}>{g.title}</h2>
          <div className="gallery__row">
            {g.rows.map((r) => (
              <figure key={r.device.id} className="gallery__cell">
                <DeviceObject device={r.device} size={size} />
                <figcaption>Sample · {r.label}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}

      <section className="gallery__section" aria-labelledby="g-unknown-type">
        <h2 id="g-unknown-type">Unknown device type (falls back to Generic)</h2>
        <div className="gallery__row">
          <figure className="gallery__cell">
            <DeviceObject
              device={{
                ...sampleDevice('generic', 'door', { level: 3, label: 'ajar' }),
                unknownType: 'door',
              }}
              size={size}
            />
            <figcaption>Sample · type “door”</figcaption>
          </figure>
        </div>
      </section>

      <section className="gallery__section" aria-labelledby="g-sizes">
        <h2 id="g-sizes">All four sizes</h2>
        <div className="gallery__row gallery__row--sizes">
          {GALLERY.map((g) =>
            SIZES.map((s) => (
              <figure key={`${g.type}-${s}`} className="gallery__cell">
                <DeviceObject device={g.rows[0]!.device} size={s} />
                <figcaption>
                  Sample · {g.type} · {s}
                </figcaption>
              </figure>
            )),
          )}
        </div>
      </section>

      <Interactive />
      <EffectsGallery />
      <SlideGallery />
      <PowerToggleGallery />
    </main>
  );
}
