// A real device's own panel on its page: how it connects, and for admins rotating or revoking its
// key. The key itself is never shown here: the hub does not give it out again.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { UdpDeviceCredentials } from '@nexus/contracts';
import type { UiDevice } from '../../api/tolerant';
import { useCanManage, useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { endpointText, udpErrorMessage } from '../../lib/provisioning';
import { FormError } from '../FormError';
import { SlideToConfirm } from '../ui/SlideToConfirm';
import { CredentialsDialog } from './CredentialsDialog';
import './udp.css';

function KeyActions({ device }: { device: UiDevice }) {
  const { api, store } = useServices();
  const [issued, setIssued] = useState<UdpDeviceCredentials>();
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState('');

  async function act(run: () => Promise<void>) {
    setError('');
    try {
      await run();
    } catch (e) {
      setError(udpErrorMessage(e));
      throw e;
    }
  }

  return (
    <div className="udp-keys">
      <p className="muted small">
        Rotating issues a new key and disconnects the device until it has it. Revoking disconnects
        the device and the hub ignores it until you rotate.
      </p>
      <SlideToConfirm
        label="Slide to rotate key"
        icon="unlock"
        successLabel="New key issued"
        errorLabel="Failed. Slide to retry"
        onConfirm={() =>
          act(async () => {
            const credentials = await api.rotateUdpDeviceKey(device.id);
            store.upsertDevice(credentials.device);
            setRevoked(false);
            setIssued(credentials);
          })
        }
      />
      <SlideToConfirm
        tone="danger"
        label="Slide to revoke key"
        successLabel="Key revoked"
        errorLabel="Failed. Slide to retry"
        onConfirm={() =>
          act(async () => {
            await api.revokeUdpDeviceKey(device.id);
            setRevoked(true);
          })
        }
      />
      {revoked && (
        <p className="notice" role="status">
          Key revoked. Rotate the key to let the device back in.
        </p>
      )}
      <FormError message={error} />
      {issued && <CredentialsDialog credentials={issued} onClose={() => setIssued(undefined)} />}
    </div>
  );
}

export function UdpDeviceSection({ device }: { device: UiDevice }) {
  const { api } = useServices();
  const isAdmin = useCanManage(device.networkId);
  const info = useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: ({ signal }) => api.getServerInfo({ signal }),
    enabled: isAdmin,
  });
  const via = device.adapterConfig.via === 'relay' ? 'relay' : 'direct';
  const udp = info.data?.udp;
  const endpoint = udp?.[via];

  return (
    <section className="panel udp-device" aria-labelledby="udp-title">
      <h2 id="udp-title">Connection</h2>
      <dl className="kv">
        <div>
          <dt>Reaches the hub</dt>
          <dd>{via === 'relay' ? 'Through the relay (UDP)' : 'Directly (UDP)'}</dd>
        </div>
        {endpoint && (
          <div>
            <dt>{via === 'relay' ? 'Relay address' : 'Hub address'}</dt>
            <dd className="mono">{endpointText(endpoint)}</dd>
          </div>
        )}
        {via === 'relay' && udp?.relay && (
          <div>
            <dt>Hub id</dt>
            <dd className="mono">{udp.relay.hubId}</dd>
          </div>
        )}
      </dl>
      {isAdmin && <KeyActions device={device} />}
    </section>
  );
}
