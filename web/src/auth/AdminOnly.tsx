import { useEffect, type ReactNode } from 'react';
import { Navigate, useParams } from 'react-router';
import { useCanManage, useCanManageAny, useDevice, useIsHubAdmin, useServices } from '../app/hooks';

export const ADMIN_ONLY_NOTICE = 'Only an admin can do this, so you were taken back.';

/** Sends someone away from a management page (the hub refuses the calls behind it anyway). */
function Guard({ allowed, to, children }: { allowed: boolean; to: string; children: ReactNode }) {
  const { toasts } = useServices();
  useEffect(() => {
    if (!allowed) toasts.push('info', ADMIN_ONLY_NOTICE);
  }, [allowed, toasts]);
  return allowed ? children : <Navigate to={to} relative="path" replace />;
}

interface Props {
  to: string;
  children: ReactNode;
}

/** The hub's owner: accounts, hub codes, the list of networks. */
export function HubAdminOnly({ to, children }: Props) {
  return (
    <Guard allowed={useIsHubAdmin()} to={to}>
      {children}
    </Guard>
  );
}

/** An admin of a network in view: adding devices, user groups. */
export function ManagerOnly({ to, children }: Props) {
  return (
    <Guard allowed={useCanManageAny()} to={to}>
      {children}
    </Guard>
  );
}

/** An admin of this device's network. */
export function DeviceManagerOnly({ to, children }: Props) {
  const { id } = useParams();
  const device = useDevice(id);
  const any = useCanManageAny();
  const own = useCanManage(device?.networkId);
  // Before the device is known only "manages something" can be asked.
  return (
    <Guard allowed={device ? own : any} to={to}>
      {children}
    </Guard>
  );
}
