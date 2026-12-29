import type { DeviceType, UpdateDeviceRequest } from '@nexus/contracts';
import type { UiDevice as Device } from '../api/tolerant';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { errorMessage } from '../api/errors';
import { useDevice, useDevicesLoaded, useServices } from '../app/hooks';
import { GroupPicker } from '../components/GroupPicker';
import { MetadataEditor } from '../components/MetadataEditor';
import { DEVICE_TYPES, typeLabel } from '../lib/format';
import { metadataToRows, rowsToMetadata, type MetaRow } from '../lib/metadata';
import { FormError } from '../components/FormError';
import { DeviceObject } from '../components/objects/DeviceObject';
import { StatusDot } from '../components/StatusDot';
import '../styles/pages-a.css';
import { NavButton } from '../components/ui/NavButton';
import { RippleLink } from '../components/ui/RippleLink';

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function EditForm({ device }: { device: Device }) {
  const { api, store } = useServices();
  const navigate = useNavigate();
  const [name, setName] = useState(device.name);
  const [type, setType] = useState<DeviceType>(device.type);
  const [rows, setRows] = useState<MetaRow[]>(() => metadataToRows(device.metadata));
  const [groupIds, setGroupIds] = useState<string[]>(() => device.groupIds.slice(0, 1));
  const [formError, setFormError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (body: UpdateDeviceRequest) => api.updateDevice(device.id, body),
    onSuccess: (d) => {
      store.upsertDevice(d);
      void navigate(`/devices/${d.id}`);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const meta = rowsToMetadata(rows);
    if (!meta.ok) {
      setFormError(meta.error);
      return;
    }
    const body: UpdateDeviceRequest = {};
    if (name.trim() !== device.name) body.name = name.trim();
    if (type !== device.type) body.type = type;
    if (!sameJson(meta.metadata, device.metadata)) body.metadata = meta.metadata;
    if (!sameJson([...groupIds].sort(), [...device.groupIds].sort())) body.groupIds = groupIds;
    if (Object.keys(body).length === 0) {
      setFormError('Nothing to save: no changes.');
      return;
    }
    m.mutate(body);
  }

  const error = formError ?? (m.error ? errorMessage(m.error) : null);
  return (
    <div className="dpage dpage--edit">
      <header className="dhead dhead--compact">
        <div className="dhead__object">
          <DeviceObject device={device} size="card" />
        </div>
        <div className="dhead__text">
          <p className="crumb">
            <RippleLink to="/#devices">Devices</RippleLink> /{' '}
            <RippleLink to={`/devices/${device.id}`}>{device.name}</RippleLink> /
          </p>
          <h1 id="edit-title" className="dhead__name">
            Edit {device.name}
          </h1>
          <p className="dhead__meta">
            <StatusDot status={device.status} />
          </p>
        </div>
      </header>
      <form className="form panel dform" onSubmit={onSubmit} aria-labelledby="edit-title">
        <label className="field">
          <span>Name</span>
          <input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value as DeviceType)}>
            {DEVICE_TYPES.map((t) => (
              <option key={t} value={t}>
                {typeLabel(t)}
              </option>
            ))}
          </select>
        </label>
        <MetadataEditor rows={rows} onChange={setRows} />
        <GroupPicker
          value={groupIds}
          onChange={setGroupIds}
          currentGroupId={device.groupIds[0]}
          deviceName={device.name}
          networkId={device.networkId}
        />
        <FormError message={error} />
        <div className="actions">
          <button type="submit" className="btn-primary" disabled={m.isPending}>
            {m.isPending ? 'Saving…' : 'Save changes'}
          </button>
          <Link className="btn" to={`/devices/${device.id}`}>
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

/** FR-DEV-04: edit name, type, metadata and groups. */
export function EditDevicePage() {
  const { id } = useParams();
  const device = useDevice(id);
  const loaded = useDevicesLoaded();
  if (!device) {
    return loaded ? (
      <div className="empty">
        <h1>Device not found</h1>
        <NavButton to="/">Back to the dashboard</NavButton>
      </div>
    ) : (
      <p role="status">Loading device…</p>
    );
  }
  return <EditForm key={device.id} device={device} />;
}
