import type { ConnectionStatus } from '@nexus/contracts';

const TEXT: Record<ConnectionStatus, string> = {
  online: 'Online',
  offline: 'Offline',
  unknown: 'Unknown',
};

/** Device connection status: a coloured dot plus text, so colour is never the only signal. */
export function StatusDot({ status }: { status: ConnectionStatus }) {
  return (
    <span className={`status status--${status}`}>
      <span className="status__dot" aria-hidden="true" />
      {TEXT[status]}
    </span>
  );
}
