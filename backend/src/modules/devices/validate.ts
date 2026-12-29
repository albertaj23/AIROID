/** Registration rules beyond the request schema (FR-DEV-01/03, NFR-SEC-03). */
import type { Capability, CreateDeviceRequest, StateMap } from '@nexus/contracts';
import { checkCapabilityValue, findCapability } from '../../core/capabilities.js';
import { NexusError } from '../../core/errors.js';
import type { Repositories } from '../../core/repositories.js';
import type { AdapterAvailability } from '../../server/deps.js';

/** "a, b, c" for messages, capped so an ErrorBody message stays well under 512 characters. */
export const listForMessage = (items: readonly string[], max = 5): string =>
  items.length > max
    ? `${items.slice(0, max).join(', ')} and ${items.length - max} more`
    : items.join(', ');

/** ErrorBody.message is at most 512 characters; an enum listing 32 values can exceed that. */
const capMessage = (m: string) => (m.length > 500 ? `${m.slice(0, 499)}…` : m);

export function requireAdapter(adapters: AdapterAvailability, request: CreateDeviceRequest): void {
  if (!adapters.isAvailable(request.connection))
    throw new NexusError(
      'ADAPTER_UNAVAILABLE',
      `The ${request.connection} adapter is not available on this hub`,
      { connection: request.connection },
    );
}

/**
 * Every initialState key must name one of the device's capabilities (400), and every value must
 * be valid for it (422 VALUE_OUT_OF_RANGE). Read-only capabilities may have a starting value: the
 * initial state is what the device reports, not a command.
 */
export function checkInitialState(
  capabilities: readonly Capability[],
  initialState: StateMap,
): void {
  const unknown = Object.keys(initialState).filter((k) => !findCapability(capabilities, k));
  if (unknown.length)
    throw new NexusError(
      'VALIDATION_FAILED',
      `initialState names unknown capabilities: ${listForMessage(unknown)}`,
      {
        issues: unknown.map((k) => ({
          path: `body.initialState.${k}`,
          message: 'not a capability of this device',
        })),
      },
    );
  for (const [name, value] of Object.entries(initialState)) {
    const cap = findCapability(capabilities, name)!;
    const check = checkCapabilityValue(cap, value);
    if (!check.ok)
      throw new NexusError(check.code, capMessage(check.message), { capability: name, value });
  }
}

/**
 * Unknown group ids in a request body are a validation error (400), not a 404. With `networkId`, a
 * group of another network is unknown too.
 */
export function requireKnownGroups(
  repos: Repositories,
  groupIds: readonly string[],
  networkId?: string,
): void {
  const unknown = [...new Set(groupIds)].filter((g) => {
    const group = repos.groups.get(g);
    return !group || (networkId !== undefined && group.networkId !== networkId);
  });
  if (unknown.length)
    throw new NexusError('VALIDATION_FAILED', `Unknown group ids: ${listForMessage(unknown)}`, {
      groupIds: unknown,
    });
}
