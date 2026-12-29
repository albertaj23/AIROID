// "Add a real device" (ADR-0013, admin only): name, type and how it reaches the hub, then the
// one-time credentials.
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import type { DeviceType, UdpDeviceCredentials, UdpVia } from '@nexus/contracts';
import { errorMessage } from '../../api/errors';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { CATEGORIES, categoryOf, typeLabel } from '../../lib/format';
import { udpErrorMessage } from '../../lib/provisioning';
import { GroupedSelect, type SelectGroup } from '../capabilities/GroupedSelect';
import { FormError } from '../FormError';
import { NetworkField } from '../networks/NetworkField';
import { CHOOSE_NETWORK, useCreateTarget } from '../networks/createTarget';
import { InlineError, LoadingSkeleton } from '../states';
import { CredentialsDialog } from './CredentialsDialog';
import './udp.css';

const TYPES: readonly DeviceType[] = [
  'light',
  'switch',
  'plug',
  'sensor',
  'thermostat',
  'speaker',
  'generic',
];

const TYPE_GROUPS: SelectGroup[] = CATEGORIES.map((c) => ({
  label: c.label,
  options: TYPES.filter((t) => categoryOf({ type: t }) === c.value).map((t) => ({
    value: t,
    label: t === 'generic' ? 'Other device' : typeLabel(t),
  })),
})).filter((g) => g.options.length > 0);

const CHOICES: readonly { via: UdpVia; label: string; hint: string; enable: string }[] = [
  {
    via: 'direct',
    label: 'Direct',
    hint: 'The device reaches the hub’s UDP port: same network, or a forwarded port.',
    enable: 'Turned off on this hub. Set NEXUS_UDP=1 (and NEXUS_LAN=1 for other machines).',
  },
  {
    via: 'relay',
    label: 'Through relay',
    hint: 'Hub and device both connect out to your relay; no open ports needed.',
    enable:
      'Not set up on this hub. Set NEXUS_RELAY_URL, NEXUS_RELAY_HUB_ID and NEXUS_RELAY_SECRET.',
  },
];

export function RealDevicePanel() {
  const { api, store } = useServices();
  const navigate = useNavigate();
  const info = useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: ({ signal }) => api.getServerInfo({ signal }),
  });
  const [name, setName] = useState('');
  const [type, setType] = useState<DeviceType>('light');
  const [picked, setPicked] = useState<UdpVia>('direct');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Held here and nowhere else (no query or mutation cache): closing the dialog forgets the key.
  const [issued, setIssued] = useState<UdpDeviceCredentials>();

  const target = useCreateTarget();
  const udp = info.data?.udp;
  const available = (v: UdpVia) => Boolean(udp?.[v]);
  const via = available(picked) ? picked : CHOICES.find((c) => available(c.via))?.via;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!via || busy) return;
    if (!name.trim()) return setError('Give the device a name.');
    if (target.missing) return setError(CHOOSE_NETWORK);
    setBusy(true);
    setError('');
    try {
      const credentials = await api.provisionUdpDevice({
        name: name.trim(),
        type,
        via,
        ...(target.id ? { networkId: target.id } : {}),
      });
      store.upsertDevice(credentials.device);
      setIssued(credentials);
    } catch (err) {
      setError(udpErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel udp-add" aria-labelledby="add-real">
      <h2 id="add-real">Real device (UDP)</h2>
      {info.isPending ? (
        <LoadingSkeleton label="Loading hub settings…" rows={2} />
      ) : info.isError ? (
        <InlineError message={errorMessage(info.error)} onRetry={() => void info.refetch()} />
      ) : (
        <form className="form" onSubmit={(e) => void onSubmit(e)} noValidate>
          <label className="field">
            <span>Name</span>
            <input maxLength={64} required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <NetworkField target={target} />
          <GroupedSelect
            label="Device type"
            value={type}
            onChange={(v) => setType(v as DeviceType)}
            groups={TYPE_GROUPS}
          />
          <fieldset className="udp-via">
            <legend>Connection</legend>
            {CHOICES.map((c) => (
              <label key={c.via} className="udp-via__choice">
                <input
                  type="radio"
                  name="udp-via"
                  value={c.via}
                  checked={via === c.via}
                  disabled={!available(c.via)}
                  aria-describedby={`udp-via-${c.via}`}
                  onChange={() => setPicked(c.via)}
                />
                <span>{c.label}</span>
                <span id={`udp-via-${c.via}`} className="muted small">
                  {available(c.via) ? c.hint : c.enable}
                </span>
              </label>
            ))}
          </fieldset>
          {udp?.relay && udp.relayStatus === 'registering' && (
            <p className="muted small">
              The relay has not passed any device traffic yet (registering).
            </p>
          )}
          {!via && (
            <p className="notice" role="note">
              Real devices are not enabled on this hub. See <code>.env.example</code>, then restart
              the hub.
            </p>
          )}
          {error && <FormError message={error} />}
          <button type="submit" className="btn-primary" disabled={!via || busy}>
            {busy ? 'Creating…' : 'Create credentials'}
          </button>
        </form>
      )}
      {issued && (
        <CredentialsDialog
          credentials={issued}
          onClose={() => {
            const { id } = issued.device;
            setIssued(undefined);
            void navigate(`/devices/${id}`);
          }}
        />
      )}
    </section>
  );
}
