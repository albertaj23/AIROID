/**
 * State module (BE-006, NFR-REL-04, FR-RT-05 server side, ADR-0004).
 *
 * The ONLY code that calls repos.states.apply. Every change goes through one atomic apply, so the
 * version bump and the change commit together; then the matching bus events are published:
 *   device.state  — when reported or desired changed (carries `changed` reported names)
 *   device.status — when the connection status changed (carries the same version)
 * A change that alters nothing is a noop: no version bump, no event.
 */
import type { ConnectionStatus, DeviceState, StateMap } from '@nexus/contracts';
import { NexusError } from '../../core/errors.js';
import type { StateChange, StateChangeResult } from '../../core/repositories.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';

export interface StateService {
  get(deviceId: string): DeviceState | undefined;
  /** One atomic change (e.g. reported + clearDesired after a command). Undefined if unknown device. */
  apply(deviceId: string, change: StateChange): StateChangeResult | undefined;
  applyReported(deviceId: string, patch: StateMap): StateChangeResult | undefined;
  setStatus(deviceId: string, status: ConnectionStatus): StateChangeResult | undefined;
  setDesired(deviceId: string, patch: StateMap): StateChangeResult | undefined;
  clearDesired(deviceId: string, names: string[] | 'all'): StateChangeResult | undefined;
}

export type StateModule = NexusModule & StateService;

const sameMap = (a: StateMap, b: StateMap) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => k in b && a[k] === b[k]);
};

export function createStateModule(deps: ModuleDeps): StateModule {
  const { repos, bus, clock } = deps;
  const access = createAccess(repos);

  const apply = (deviceId: string, change: StateChange): StateChangeResult | undefined => {
    const before = repos.states.get(deviceId);
    if (!before) return undefined;
    const at = clock.nowIso();
    const res = repos.states.apply(deviceId, change, at);
    if (!res || res.noop) return res;
    const desiredChanged = !sameMap(before.desired, res.state.desired);
    if (res.changed.length > 0 || desiredChanged || !res.statusChanged)
      bus.publish({ type: 'device.state', state: res.state, changed: res.changed, at });
    if (res.statusChanged)
      bus.publish({
        type: 'device.status',
        deviceId,
        status: res.status,
        version: res.state.version,
        at,
      });
    return res;
  };

  return {
    name: 'state',
    get: (deviceId) => repos.states.get(deviceId),
    apply,
    applyReported: (deviceId, patch) => apply(deviceId, { reported: patch }),
    setStatus: (deviceId, status) => apply(deviceId, { status }),
    setDesired: (deviceId, patch) => apply(deviceId, { desired: patch }),
    clearDesired: (deviceId, names) => apply(deviceId, { clearDesired: names }),
    routes: (scope) => {
      route(scope, 'getDeviceState', async (req) => {
        const { id } = req.params as { id: string };
        access.requireDevice(sessionOf(req), id);
        const state = repos.states.get(id);
        if (!state) throw new NexusError('NOT_FOUND', `Device ${id} not found`, { deviceId: id });
        return state;
      });
    },
  };
}
