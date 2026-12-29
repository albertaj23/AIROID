import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../api/errors';
import { useServices } from '../app/hooks';
import { queryKeys } from '../app/services';
import { QrCode } from '../components/QrCode';
import { CopyButton } from '../components/widgets/CopyButton';
import { EmptyState, InlineError, LoadingSkeleton } from '../components/states';
import '../styles/pages-b.css';
import { useMotionAllowed } from '../components/objects/useTween';
import { connectLink, isLoopbackUrl } from '../lib/connectLink';

/**
 * "Connect a phone" (WEB-006, SRS §8): the hub's LAN URLs from GET /server/info as QR codes the
 * Android app scans. Each code holds only `nexus://connect?url=…`; the phone signs in itself.
 */
export function ConnectPage() {
  const { api } = useServices();
  const info = useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: ({ signal }) => api.getServerInfo({ signal }),
  });
  const motion = useMotionAllowed();
  const lanUrls = (info.data?.urls ?? []).filter((u) => !isLoopbackUrl(u));

  return (
    <section className="page-b page-connect" aria-labelledby="connect-title">
      <div className="page-head">
        <h1 id="connect-title">Connect a phone</h1>
      </div>
      {info.isPending ? (
        <LoadingSkeleton label="Loading hub addresses…" variant="cards" rows={1} />
      ) : info.isError ? (
        <InlineError message={errorMessage(info.error)} onRetry={() => void info.refetch()} />
      ) : !info.data.lan ? (
        <LanOff />
      ) : lanUrls.length === 0 ? (
        <div className="panel" role="note" aria-label="No network address">
          <h2>No network address found</h2>
          <p>
            LAN mode is on, but this computer has no Wi-Fi or Ethernet address right now. Join a
            network (or start a hotspot), then reload this page.
          </p>
        </div>
      ) : (
        <>
          <ol className="steps">
            <li>Put the phone on the same Wi-Fi network as this computer (or its hotspot).</li>
            <li>
              Scan a code below with the phone’s camera. It opens the AIROID app with this hub’s
              address filled in.
            </li>
            <li>Sign in on the phone. The code contains only the hub address, never a password.</li>
          </ol>
          <ul className="qr-grid">
            {lanUrls.map((url) => (
              <li key={url} className="panel qr-card">
                <div className="portal" data-motion={motion ? 'running' : 'static'}>
                  <span className="portal__ring portal__ring--outer" aria-hidden="true" />
                  <span className="portal__ring portal__ring--mid" aria-hidden="true" />
                  <span className="portal__ring portal__ring--inner" aria-hidden="true" />
                  <div className="portal__qr">
                    <QrCode value={connectLink(url)} label={`QR code for ${url}`} />
                  </div>
                </div>
                <p className="mono connect-url">{url}</p>
                <CopyButton text={url} label={`Copy address ${url}`} />
                <p className="muted small">If scanning fails, type this address in the app.</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** A dim, still portal: the Connect page's rings with no QR, because there is nothing to scan yet. */
function PortalArt() {
  return (
    <svg viewBox="0 0 160 160" width="132" height="132" focusable="false">
      <circle cx="80" cy="80" r="74" className="empty-state__ring" />
      <circle cx="80" cy="80" r="62" className="empty-state__ring portal-art__mid" />
      <circle cx="80" cy="80" r="46" className="portal-art__inner" />
      <rect x="56" y="56" width="48" height="48" rx="12" className="empty-state__body" />
      <circle cx="80" cy="80" r="6" className="empty-state__dot" />
    </svg>
  );
}

function LanOff() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div role="note" aria-label="LAN mode is off" className="lan-off">
      <EmptyState
        art={<PortalArt />}
        title="LAN mode is off"
        action={
          <button
            type="button"
            className="btn"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
          >
            How to turn on LAN mode
          </button>
        }
      >
        This hub only accepts connections from this computer, so a phone cannot reach it. To connect
        a phone, restart the hub with <code>NEXUS_LAN=1</code>; it then listens on your local
        network and this page shows a code to scan.
      </EmptyState>
      <div id={panelId} className="lan-off__steps" hidden={!open}>
        <ol className="steps">
          <li>Stop the hub (Ctrl+C in the terminal where it runs).</li>
          <li>
            Start it again with <code>NEXUS_LAN=1 pnpm start</code>.
          </li>
          <li>Reload this page: a code appears for each network address.</li>
        </ol>
      </div>
    </div>
  );
}
