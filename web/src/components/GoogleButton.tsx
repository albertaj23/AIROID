import type { SetupStatus } from '@nexus/contracts';
import { useServices } from '../app/hooks';
import { offersGoogle } from '../lib/google';

/** "or / Continue with Google": a full-page redirect, shown only where it can work. */
export function GoogleButton({ setup, join }: { setup: SetupStatus | undefined; join?: string }) {
  const { api } = useServices();
  if (!offersGoogle(setup)) return null;
  return (
    <>
      <p className="auth-or muted small">or</p>
      <a className="btn auth-google" href={api.googleStartUrl(join)}>
        Continue with Google
      </a>
    </>
  );
}
