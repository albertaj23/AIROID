import type { UiDevice as Device } from '../api/tolerant';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import '../styles/pages-a.css';
import { useNavigate, useParams } from 'react-router';
import { errorMessage } from '../api/errors';
import {
  useDevice,
  useDevicesLoaded,
  useGroups,
  useAuth,
  useCanManage,
  useInView,
  useMemberships,
  useServices,
} from '../app/hooks';
import { CapabilityControl } from '../components/CapabilityControl';
import { useActivityAccess } from '../app/useActivityAccess';
import { CommandHistory } from '../components/CommandHistory';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DevicePager } from '../components/shell/DevicePager';
import { CommandLatency } from '../components/charts/CommandLatency';
import { LiveReadings } from '../components/charts/LiveReadings';
import { DeviceObject } from '../components/objects/DeviceObject';
import { canDraw } from '../components/overview/canDraw';
import { InlineName } from '../components/overview/InlineRename';
import { ReportedDesired } from '../components/overview/FocusSheet';
import { StatusDot } from '../components/StatusDot';
import { UdpDeviceSection } from '../components/udp/UdpDeviceSection';
import { deviceTypeLabel } from '../lib/format';
import { NavButton } from '../components/ui/NavButton';
import { RippleLink } from '../components/ui/RippleLink';

/**
 * FR-SIM-05: take a simulated device offline or bring it back. Offered only for a known status:
 * "Bring online" for offline, "Take offline" for online. While the status is "unknown" (a new
 * device before its first status report) there is nothing sensible to offer.
 */
function ConnectivityToggle({ device }: { device: Device }) {
  const { api, store } = useServices();
  const goOnline = device.status === 'offline';
  const m = useMutation({
    mutationFn: () => api.setSimulatorConnectivity(device.id, { online: goOnline }),
    onSuccess: async (d) => {
      store.upsertDevice(d);
      // This response carries no state version, so the version guard cannot take its status
      // (ADR-0004). Read the versioned device; realtime (device:status) normally beats us to it.
      try {
        store.upsertDevice(await api.getDevice(device.id));
      } catch {
        /* realtime or the next snapshot will catch up */
      }
    },
  });
  if (device.status === 'unknown') return null;
  return (
    <>
      <button type="button" onClick={() => m.mutate()} disabled={m.isPending}>
        {m.isPending ? 'Working…' : goOnline ? 'Bring online' : 'Take offline'}
      </button>
      {m.error && (
        <p className="error" role="alert">
          {errorMessage(m.error)}
        </p>
      )}
    </>
  );
}

function RemoveDevice({ device }: { device: Device }) {
  const { api, store, toasts } = useServices();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const m = useMutation({
    mutationFn: () => api.deleteDevice(device.id),
    onSuccess: () => {
      store.removeDevice(device.id);
      toasts.push('success', `${device.name} was removed.`);
      void navigate('/');
    },
  });
  return (
    <>
      <button type="button" className="btn-danger" onClick={() => setOpen(true)}>
        Remove
      </button>
      {open && (
        <ConfirmDialog
          title={`Remove ${device.name}?`}
          confirmLabel="Slide to remove device"
          busyLabel="Removing…"
          successLabel="Removed"
          busy={m.isPending}
          error={m.error ? errorMessage(m.error) : undefined}
          onConfirm={() => m.mutateAsync()}
          onCancel={() => {
            m.reset();
            setOpen(false);
          }}
        >
          <p>The device and its state are removed. Its command and event history is kept.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** Numeric capabilities a sensor or plug only reports (a reading, not a setting). */
function readingCapabilities(device: Device): string[] {
  if (device.type !== 'sensor' && device.type !== 'plug' && device.type !== 'switch') return [];
  return device.capabilities
    .filter((c) => (c.type === 'integer' || c.type === 'number') && !c.writable)
    .map((c) => c.name)
    .slice(0, 4);
}

/** FR-UI-04/05: capabilities, status and controls of one device, live from the store. */
export function DeviceDetailPage() {
  const { id } = useParams();
  const device = useDevice(id);
  const activity = useActivityAccess();
  const showActivity = activity.ready && activity.networkAllowed(device?.networkId);
  const loaded = useDevicesLoaded();
  const groups = useGroups();
  const [charts] = useState(canDraw);
  const admin = useCanManage(device?.networkId);
  const inView = useInView();
  const memberships = useMemberships();
  const { scope } = useServices();
  const { user } = useAuth();

  if (!device) {
    return loaded ? (
      <div className="empty">
        <h1>Device not found</h1>
        <p>It may have been removed.</p>
        <NavButton to="/">Back to the dashboard</NavButton>
      </div>
    ) : (
      <p role="status">Loading device…</p>
    );
  }

  // The switcher hides it: say where it is instead of drawing half of its page.
  if (user && !inView(device)) {
    const network = memberships?.find((n) => n.id === device.networkId);
    return (
      <div className="empty">
        <h1>In another network</h1>
        <p>This device is in {network?.name ?? 'a network you are not showing'}.</p>
        <button
          type="button"
          className="btn-primary"
          onClick={() => scope.set(user.id, network?.id ?? 'all')}
        >
          Show {network?.name ?? 'all networks'}
        </button>
      </div>
    );
  }

  const groupNames = groups.filter((g) => device.groupIds.includes(g.id)).map((g) => g.name);
  const meta = Object.entries(device.metadata);
  const readings = readingCapabilities(device);
  // A provisioned device has no capabilities until its first `hello` (ADR-0013).
  const awaitingHello = device.connection === 'udp' && device.capabilities.length === 0;

  return (
    // Keyed: turning to another device starts its page afresh, with or without a transition.
    <article key={device.id} aria-labelledby="device-title" className="detail dpage">
      <DevicePager deviceId={device.id} />
      <header className="dhead">
        <div className="dhead__object">
          <DeviceObject device={device} size="stage" />
        </div>
        <div className="dhead__text">
          <p className="crumb">
            <RippleLink to="/#devices">Devices</RippleLink> /
          </p>
          <h1 id="device-title" className="dhead__name">
            <InlineName key={device.id} device={device} />
          </h1>
          <p className="dhead__meta">
            <StatusDot status={device.status} />
            <span className="muted">
              {deviceTypeLabel(device)} · {device.connection}
            </span>
          </p>
          {admin && (
            <div className="actions">
              {device.connection === 'simulator' && <ConnectivityToggle device={device} />}
              <NavButton to={`/devices/${device.id}/edit`}>Edit</NavButton>
            </div>
          )}
        </div>
      </header>

      {device.status === 'offline' && !awaitingHello && (
        <p className="notice" role="note">
          This device is offline. Commands will fail until it reconnects.
        </p>
      )}

      <div className="dgrid">
        <div className="dgrid__main">
          <section className="panel" aria-labelledby="caps-title">
            <h2 id="caps-title">Controls</h2>
            {awaitingHello ? (
              <p role="status">Waiting for the device to connect…</p>
            ) : (
              <div className="caps">
                {device.capabilities.map((c) => (
                  <CapabilityControl key={c.name} device={device} capability={c} />
                ))}
              </div>
            )}
          </section>
          {device.connection === 'udp' && <UdpDeviceSection device={device} />}
        </div>
        <div className="dgrid__side">
          <section className="panel" aria-labelledby="state-title">
            <h2 id="state-title">State</h2>
            <ReportedDesired device={device} />
          </section>
          {charts && showActivity && <CommandLatency deviceId={device.id} />}
          {charts &&
            readings.map((name) => (
              <LiveReadings key={name} deviceId={device.id} capability={name} />
            ))}
          {showActivity && <CommandHistory device={device} />}
        </div>
      </div>

      <section className="panel" aria-labelledby="info-title">
        <h2 id="info-title">Details</h2>
        <dl className="kv">
          <div>
            <dt>Groups</dt>
            <dd>{groupNames.length ? groupNames.join(', ') : 'None'}</dd>
          </div>
          {meta.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{String(v)}</dd>
            </div>
          ))}
          <div>
            <dt>Device id</dt>
            <dd className="mono">{device.id}</dd>
          </div>
        </dl>
      </section>

      {admin && (
        <section className="panel danger-zone" aria-labelledby="danger-title">
          <h2 id="danger-title">Danger zone</h2>
          <p className="muted">
            Removing a device deletes it and its state from this hub. Its command and event history
            is kept.
          </p>
          <RemoveDevice device={device} />
        </section>
      )}
    </article>
  );
}
