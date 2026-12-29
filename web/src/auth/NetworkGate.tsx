import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../app/hooks';
import { belongsOnWelcome, WELCOME } from '../app/network';

/** An account in no network has no devices to look at: it goes to the welcome screen. */
export function NetworkGate({ children }: { children: ReactNode }) {
  const { user, access } = useAuth();
  const { pathname } = useLocation();
  return belongsOnWelcome(pathname, user, access) ? <Navigate to={WELCOME} replace /> : children;
}
