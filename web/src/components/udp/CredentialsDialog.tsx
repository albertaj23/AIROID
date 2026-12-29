// The one-time credentials of a real device (ADR-0013). The key lives only in the props of this
// dialog: when its owner drops them it is gone. It is never cached, stored or logged.
import { useEffect, useId, useRef } from 'react';
import type { UdpDeviceCredentials } from '@nexus/contracts';
import { useDevice } from '../../app/hooks';
import {
  PROVISIONING_FORMAT,
  endpointText,
  nodeCommand,
  provisioningString,
  pythonCommand,
} from '../../lib/provisioning';
import { QrCode } from '../QrCode';
import { useModalFocus } from '../useModalFocus';
import { CopyButton } from '../widgets/CopyButton';
import './udp.css';

function Value({ label, value, copy }: { label: string; value: string; copy: string }) {
  return (
    <div className="cred__row">
      <dt>{label}</dt>
      <dd>
        <code className="cred__code">{value}</code>
        <CopyButton text={value} label={copy} />
      </dd>
    </div>
  );
}

/** Whether the device has been heard from since these credentials were issued. */
function Connection({ id }: { id: string }) {
  const device = useDevice(id);
  const connected = device?.status === 'online' && device.capabilities.length > 0;
  return (
    <p className="cred__wait" role="status" data-connected={connected || undefined}>
      {connected ? 'The device is connected.' : 'Waiting for the device to connect…'}
    </p>
  );
}

const stay = () => undefined;

export function CredentialsDialog({
  credentials,
  onClose,
}: {
  credentials: UdpDeviceCredentials;
  onClose: () => void;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Escape does not close: the key cannot be shown again, so closing takes the button.
  useModalFocus(box, stay);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const { device, key, connect } = credentials;

  return (
    <div className="modal-backdrop">
      <div
        ref={box}
        className="modal modal--wide cred"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} ref={heading} tabIndex={-1}>
          Credentials for {device.name}
        </h2>
        <p className="cred__warning" role="note">
          <strong>This key is shown once — store it now.</strong> Anyone who has it can pose as this
          device. If you lose it, rotate the key on the device page.
        </p>
        <dl className="cred__list">
          <Value label="Device id" value={device.id} copy="Copy the device id" />
          <Value label="Key" value={key} copy="Copy the key" />
          <Value
            label={connect.mode === 'direct' ? 'Hub address' : 'Relay address'}
            value={endpointText(connect)}
            copy="Copy the address"
          />
          {connect.mode === 'relay' && (
            <Value label="Hub id" value={connect.hubId} copy="Copy the hub id" />
          )}
        </dl>
        <figure className="cred__qr">
          <QrCode value={provisioningString(credentials)} label="Provisioning QR code" size={220} />
          <figcaption className="muted small">
            The code holds <code>{PROVISIONING_FORMAT}</code> — the key included, so treat a photo
            of it like the key itself.
          </figcaption>
        </figure>
        <CopyButton text={provisioningString(credentials)} label="Copy the provisioning string" />
        <h3>Try it from the repository</h3>
        <p className="muted small">
          Node client, from the repository root (build it first). Your shell history keeps the key.
        </p>
        <pre className="cred__code">{nodeCommand(credentials)}</pre>
        <CopyButton text={nodeCommand(credentials)} label="Copy the Node command" />
        <p className="muted small">
          Python example (an emulated light), from <code>devices/python</code>.
        </p>
        <pre className="cred__code">{pythonCommand(credentials)}</pre>
        <CopyButton text={pythonCommand(credentials)} label="Copy the Python command" />
        <Connection id={device.id} />
        <div className="modal__actions">
          <button type="button" className="btn-primary" onClick={onClose}>
            I stored the key, close
          </button>
        </div>
      </div>
    </div>
  );
}
