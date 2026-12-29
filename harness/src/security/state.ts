/**
 * TST-003: a fingerprint of everything a request could change, read through the public API, so a
 * fuzz case can assert that a rejected request changed nothing (NFR-SEC-03).
 *
 * Left out on purpose: state `version`/`updatedAt` and read-only reported values, which the
 * simulator's drift loop may move at any time without any request.
 */
import {
  API_PREFIX,
  CandidateListResponse,
  CommandPage,
  DeviceListResponse,
  EventPage,
  GroupListResponse,
  UserGroupList,
} from '@nexus/contracts';

/** GET `${API_PREFIX}${path}` with a valid session; resolves the parsed JSON (status 200 only). */
export type ApiGet = (path: string) => Promise<unknown>;

export async function stateFingerprint(get: ApiGet): Promise<string> {
  const devices = DeviceListResponse.parse(await get('/devices?include=state')).items;
  const groups = GroupListResponse.parse(await get('/groups')).items;
  const candidates = CandidateListResponse.parse(await get('/discovery/candidates')).items;
  const events = EventPage.parse(await get('/events?limit=200')).items;
  const userGroups = UserGroupList.parse(await get('/user-groups')).items;
  const commands: Record<string, unknown> = {};
  for (const d of devices)
    commands[d.id] = CommandPage.parse(await get(`/devices/${d.id}/commands?limit=200`)).items;
  return JSON.stringify({
    devices: devices.map(({ state, ...d }) => {
      const writable = new Set(d.capabilities.filter((c) => c.writable).map((c) => c.name));
      const reported = Object.fromEntries(
        Object.entries(state?.reported ?? {}).filter(([k]) => writable.has(k)),
      );
      return { ...d, state: { desired: state?.desired, reported } };
    }),
    groups,
    userGroups,
    candidates,
    events,
    commands,
  });
}

export const apiPath = (p: string) => `${API_PREFIX}${p}`;

/**
 * Waits (bounded) until no device has a pending command, so two fingerprints compare quiet states:
 * a command a previous valid fuzz case submitted (e.g. a group command) may still be finishing.
 * 10 s, not 2 s: under parallel load a 1 ms simulator command can take seconds to settle
 * ("state changed after a rejected body" flakes, Waves 5C–5G). It returns as soon as nothing is pending.
 */
export async function waitForQuietCommands(get: ApiGet, timeoutMs = 10_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const devices = DeviceListResponse.parse(await get('/devices')).items;
    let pending = false;
    for (const d of devices) {
      const page = CommandPage.parse(await get(`/devices/${d.id}/commands?limit=20`));
      if (page.items.some((c) => c.status === 'pending')) pending = true;
    }
    if (!pending) return;
    await new Promise((r) => setTimeout(r, 10));
  }
}
