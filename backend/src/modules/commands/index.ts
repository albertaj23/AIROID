/**
 * Command manager (BE-006, FR-CMD-01…07, ADR-0005 + addendum, EXECUTION_PLAN §4.3).
 *
 *   POST /devices/:id/commands
 *     1. unknown device → 404; `toggle` → `set` with the negated reported value
 *     2. validate (exists, writable, value) → 422 + persisted `rejected` record (details.commandId)
 *     3. persist `pending`, set desired
 *     4. per-device FIFO queue (one device never runs two commands at once)
 *     5. offline → failed DEVICE_OFFLINE, no dispatch
 *     6. dispatch with config.commandTimeoutMs → timed_out ADAPTER_TIMEOUT / failed <adapter code>
 *     7. success → reported + clear desired in one state change; resultVersion = new version
 *     8. always: desired cleared, command.completed published
 *     9. 200 final record, or 202 pending after config.commandWaitMs
 *
 *   Idempotency (CCR-REV-001): a request with `idempotencyKey` that matches an earlier command on
 *   the same device returns that command instead of running again (in flight → wait on the same
 *   completion; final → the stored record; rejected → the same 422). Same key, different payload →
 *   409 CONFLICT. The key is stored as a top-level field; `request` is kept without it.
 */
import type {
  CommandRecord,
  CommandRequest,
  ErrorBody,
  ErrorCode,
  GroupCommandRequest,
  GroupCommandResponse,
  ScalarValue,
} from '@nexus/contracts';
import type { CommandResult, DeviceCommand } from '../../core/adapter.js';
import { checkCapabilityValue, findCapability } from '../../core/capabilities.js';
import { actingAs } from '../../core/actor.js';
import { NexusError } from '../../core/errors.js';
import type { CommandCompletion } from '../../core/repositories.js';
import { route } from '../../server/http.js';
import { createAccess, sessionOf, type AccessSession } from '../access/index.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import type { StateService } from '../state/index.js';

export interface CommandDispatcher {
  dispatch(deviceId: string, cmd: DeviceCommand): Promise<CommandResult>;
}

export interface CommandsCollaborators {
  state: Pick<StateService, 'apply' | 'setDesired' | 'clearDesired'>;
  protocol: CommandDispatcher;
}

export interface CommandSubmission {
  /** The record as persisted when it was accepted (pending). */
  accepted: CommandRecord;
  /** Settles with the final record; never rejects. */
  done: Promise<CommandRecord>;
}

export interface CommandsService {
  /** Validates, persists and enqueues a command. Throws NexusError for 404 and validation failures. */
  submit(deviceId: string, request: CommandRequest, actorId?: string): CommandSubmission;
  /** submit + wait up to config.commandWaitMs. `final` is false when the wait limit was hit. */
  execute(
    deviceId: string,
    request: CommandRequest,
    actorId?: string,
  ): Promise<{ record: CommandRecord; final: boolean }>;
  /** Resolves when every queued command has finished (tests, shutdown). */
  idle(): Promise<void>;
}

export type CommandsModule = NexusModule & CommandsService;

/** Same command, ignoring the idempotency key. */
const samePayload = (a: CommandRequest, b: CommandRequest): boolean =>
  a.type === b.type &&
  a.capability === b.capability &&
  (a.type !== 'set' || (b.type === 'set' && Object.is(a.value, b.value)));

const errMessage = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, 512) || 'error';

export function createCommandsModule(
  deps: ModuleDeps,
  collaborators: CommandsCollaborators,
): CommandsModule {
  const { repos, bus, clock, ids, log, config } = deps;
  const { state, protocol } = collaborators;
  const access = createAccess(repos);

  /** Completion of every command still running, by id (idempotent retries attach to these). */
  const inflight = new Map<string, Promise<CommandRecord>>();
  /** Tail of each device's FIFO queue. */
  const queues = new Map<string, Promise<unknown>>();
  /** `${deviceId}|${capability}` → id of the command whose value is currently in desired. */
  const desiredOwner = new Map<string, string>();
  const ownerKey = (deviceId: string, cap: string) => `${deviceId}|${cap}`;

  /** A repeated key answers with the first record: its sender is named only to who may know. */
  const forCaller = (session: AccessSession, record: CommandRecord): CommandRecord => {
    if (!record.actor || access.canReadCommand(session, record)) return record;
    const { actor: _actor, ...rest } = record;
    return rest;
  };

  const publishCompleted = (command: CommandRecord) =>
    bus.publish({ type: 'command.completed', command, at: clock.nowIso() });

  const enqueue = <T>(deviceId: string, task: () => Promise<T>): Promise<T> => {
    const prev = queues.get(deviceId) ?? Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.catch(() => undefined);
    queues.set(deviceId, tail);
    void tail.then(() => {
      if (queues.get(deviceId) === tail) queues.delete(deviceId);
    });
    return run;
  };

  /** Dispatch with the adapter timeout. Late results after a timeout are ignored. */
  const dispatchWithTimeout = (
    deviceId: string,
    cmd: DeviceCommand,
  ): Promise<CommandResult | 'timeout'> =>
    new Promise((resolve) => {
      const timer = clock.setTimeout(() => resolve('timeout'), config.commandTimeoutMs);
      protocol.dispatch(deviceId, cmd).then(
        (r) => {
          clock.clearTimeout(timer);
          resolve(r);
        },
        (err: unknown) => {
          clock.clearTimeout(timer);
          resolve({ ok: false, code: 'ADAPTER_ERROR', message: errMessage(err) });
        },
      );
    });

  const run = async (record: CommandRecord, cmd: DeviceCommand): Promise<CommandRecord> => {
    const key = ownerKey(record.deviceId, cmd.capability);
    const ownsDesired = () => desiredOwner.get(key) === record.id;
    let released: string[] | undefined;
    /** Desired keys this command may clear (once): only while its value is still the desired one. */
    const releaseDesired = (): string[] => {
      if (released) return released;
      released = ownsDesired() ? [cmd.capability] : [];
      if (released.length > 0) desiredOwner.delete(key);
      return released;
    };
    let completion: Omit<CommandCompletion, 'completedAt'>;
    try {
      const device = repos.devices.get(record.deviceId);
      let result: CommandResult | 'timeout';
      if (!device) {
        result = { ok: false, code: 'ADAPTER_ERROR', message: 'Device was removed' };
      } else if (device.status === 'offline') {
        result = { ok: false, code: 'DEVICE_OFFLINE', message: `${device.name} is offline` };
      } else {
        result = await dispatchWithTimeout(record.deviceId, cmd);
      }
      if (result === 'timeout') {
        state.clearDesired(record.deviceId, releaseDesired());
        completion = {
          status: 'timed_out',
          error: {
            code: 'ADAPTER_TIMEOUT',
            message: `Device did not answer within ${config.commandTimeoutMs} ms`,
          },
        };
      } else if (!result.ok) {
        state.clearDesired(record.deviceId, releaseDesired());
        completion = { status: 'failed', error: { code: result.code, message: result.message } };
      } else {
        const reported = result.reported;
        const res = actingAs(record.actor?.id, () =>
          state.apply(record.deviceId, { reported, clearDesired: releaseDesired() }),
        );
        completion = res
          ? { status: 'succeeded', resultVersion: res.state.version }
          : { status: 'succeeded' };
      }
    } catch (err) {
      log.error({ err, commandId: record.id }, 'command execution failed');
      try {
        state.clearDesired(record.deviceId, releaseDesired());
      } catch {
        /* the device may be gone; nothing left to clear */
      }
      completion = { status: 'failed', error: { code: 'INTERNAL', message: errMessage(err) } };
    }
    const final = repos.commands.complete(record.id, {
      ...completion,
      completedAt: clock.nowIso(),
    }) ?? { ...record, ...completion, completedAt: clock.nowIso() };
    publishCompleted(final);
    return final;
  };

  const reject = (record: CommandRecord, code: ErrorCode, message: string): never => {
    const error: ErrorBody = { code, message };
    const rejected: CommandRecord = {
      ...record,
      status: 'rejected',
      error,
      completedAt: record.createdAt,
    };
    repos.commands.create(rejected);
    publishCompleted(rejected);
    throw new NexusError(code, message, { commandId: record.id });
  };

  const submit = (
    deviceId: string,
    submitted: CommandRequest,
    actorId?: string,
  ): CommandSubmission => {
    const { idempotencyKey, ...rest } = submitted;
    const request = rest as CommandRequest;
    const device = repos.devices.get(deviceId, { withState: true });
    if (!device) throw new NexusError('NOT_FOUND', `Device ${deviceId} not found`, { deviceId });
    if (idempotencyKey !== undefined) {
      const existing = repos.commands.findByIdempotencyKey(deviceId, idempotencyKey);
      if (existing) {
        if (!samePayload(existing.request, request))
          throw new NexusError(
            'CONFLICT',
            'This idempotency key was already used for a different command',
            { commandId: existing.id, idempotencyKey },
          );
        if (existing.status === 'rejected') {
          const err = existing.error ?? { code: 'VALIDATION_FAILED', message: 'rejected' };
          throw new NexusError(err.code, err.message, { commandId: existing.id });
        }
        return {
          accepted: existing,
          done: inflight.get(existing.id) ?? Promise.resolve(existing),
        };
      }
    }
    const user = actorId === undefined ? undefined : repos.users.get(actorId);
    const base: CommandRecord = {
      id: ids.next('command'),
      deviceId,
      ...(user ? { actor: { id: user.id, username: user.username } } : {}),
      request,
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
      status: 'pending',
      createdAt: clock.nowIso(),
    };
    const cap = findCapability(device.capabilities, request.capability);
    if (!cap)
      return reject(
        base,
        'CAPABILITY_UNSUPPORTED',
        `${device.name} has no capability "${request.capability}"`,
      );
    let value: ScalarValue;
    if (request.type === 'toggle') {
      if (cap.type !== 'boolean')
        return reject(
          base,
          'CAPABILITY_UNSUPPORTED',
          `toggle needs a boolean capability; ${cap.name} is ${cap.type}`,
        );
      value = device.state?.reported[cap.name] !== true;
    } else {
      value = request.value;
    }
    if (!cap.writable) return reject(base, 'CAPABILITY_READ_ONLY', `${cap.name} is read-only`);
    const check = checkCapabilityValue(cap, value);
    if (!check.ok) return reject(base, check.code, check.message);

    repos.commands.create(base);
    desiredOwner.set(ownerKey(deviceId, cap.name), base.id);
    state.setDesired(deviceId, { [cap.name]: value });
    const cmd: DeviceCommand = { capability: cap.name, value, id: base.id };
    const done = enqueue(deviceId, () => run(base, cmd));
    inflight.set(base.id, done);
    void done.finally(() => inflight.delete(base.id));
    return { accepted: base, done };
  };

  const execute = async (deviceId: string, request: CommandRequest, actorId?: string) => {
    const { accepted, done } = submit(deviceId, request, actorId);
    return new Promise<{ record: CommandRecord; final: boolean }>((resolve) => {
      const timer = clock.setTimeout(
        () => resolve({ record: repos.commands.get(accepted.id) ?? accepted, final: false }),
        config.commandWaitMs,
      );
      void done.then((record) => {
        clock.clearTimeout(timer);
        resolve({ record, final: true });
      });
    });
  };

  return {
    name: 'commands',
    submit,
    execute,
    async idle() {
      while (queues.size > 0) await Promise.all([...queues.values()]);
    },

    async start() {
      const failed = repos.commands.failPending(
        { code: 'INTERNAL', message: 'server restarted' },
        clock.nowIso(),
      );
      if (failed.length === 0) return;
      log.warn({ count: failed.length }, 'marked pending commands failed after restart');
      // ADR-0005: a failure clears desired (TST-001-F1). One state change per device, for the
      // capabilities its failed commands were setting; a removed device is skipped.
      const caps = new Map<string, Set<string>>();
      for (const c of failed) {
        const set = caps.get(c.deviceId) ?? new Set<string>();
        set.add(c.request.capability);
        caps.set(c.deviceId, set);
      }
      for (const [deviceId, names] of caps) {
        try {
          state.clearDesired(deviceId, [...names].sort());
        } catch (err) {
          log.error({ err, deviceId }, 'could not clear desired after restart');
        }
      }
      // Logged and sent like every other failure (TST-001-F2, FR-LOG-02).
      for (const c of failed) publishCompleted(c);
    },

    routes: (scope) => {
      route(scope, 'executeCommand', async (req, reply) => {
        const { id } = req.params as { id: string };
        const session = sessionOf(req);
        access.requireDevice(session, id);
        const { record, final } = await execute(id, req.body as CommandRequest, session.user.id);
        reply.code(final ? 200 : 202);
        return forCaller(session, record);
      });

      // ADR-0011: one set for every member of a group; each member gets its own command.
      route(scope, 'executeGroupCommand', async (req, reply): Promise<GroupCommandResponse> => {
        const { id } = req.params as { id: string };
        const body = req.body as GroupCommandRequest;
        // A group the caller was not granted looks exactly like an unknown one (ADR-0015).
        const session = sessionOf(req);
        const group = access.canControlGroup(session, id) ? repos.groups.get(id) : undefined;
        if (!group) throw new NexusError('NOT_FOUND', `Group ${id} not found`, { groupId: id });
        const items: GroupCommandResponse['items'] = [];
        for (const deviceId of group.deviceIds) {
          const device = repos.devices.get(deviceId);
          if (!device) continue; // removed meanwhile
          const cap = findCapability(device.capabilities, body.capability);
          if (!cap) {
            items.push({ deviceId, outcome: 'skipped', reason: 'no_capability' });
            continue;
          }
          if (!cap.writable) {
            items.push({ deviceId, outcome: 'skipped', reason: 'read_only' });
            continue;
          }
          const request: CommandRequest = {
            type: 'set',
            capability: body.capability,
            value: body.value,
            // Keys are scoped per device (ADR-0005 addendum), so one key is safe for every member.
            ...(body.idempotencyKey !== undefined ? { idempotencyKey: body.idempotencyKey } : {}),
          };
          try {
            items.push({
              deviceId,
              outcome: 'submitted',
              command: forCaller(session, submit(deviceId, request, session.user.id).accepted),
            });
          } catch (err) {
            // A value this member rejects (e.g. out of its range) is a rejected command on that member,
            // reported in its item; anything else (409 key conflict) fails the whole request.
            const commandId =
              err instanceof NexusError
                ? (err.details?.commandId as string | undefined)
                : undefined;
            const found = commandId ? repos.commands.get(commandId) : undefined;
            const rejected =
              err instanceof NexusError && err.code !== 'CONFLICT' && found?.status === 'rejected'
                ? found
                : undefined;
            if (!rejected) throw err;
            items.push({ deviceId, outcome: 'submitted', command: rejected });
          }
        }
        if (items.length > 0 && items.every((i) => i.outcome === 'skipped'))
          throw new NexusError(
            'CAPABILITY_UNSUPPORTED',
            `No device in ${group.name} can set ${body.capability}`,
            { groupId: id, capability: body.capability },
          );
        log.info(
          { groupId: id, capability: body.capability, members: items.length },
          'group command submitted',
        );
        reply.code(202);
        return { groupId: id, items };
      });

      route(scope, 'listDeviceCommands', async (req) => {
        const { id } = req.params as { id: string };
        const { limit, before } = req.query as { limit: number; before?: string };
        const session = sessionOf(req);
        access.requireDevice(session, id);
        // ADR-0020: one device is in one network, so the whole history is seen or none of it.
        const network = repos.devices.networkIdOf(id) ?? repos.commands.networkOfDevice(id);
        if (!access.canSeeActivity(session, network)) return { items: [] };
        const page = repos.commands.listByDevice(id, {
          limit,
          ...(before !== undefined ? { before } : {}),
        });
        // History outlives the device; 404 only when there is neither a device nor history.
        if (!repos.devices.get(id) && page.items.length === 0 && before === undefined)
          throw new NexusError('NOT_FOUND', `Device ${id} not found`, { deviceId: id });
        return page;
      });

      route(scope, 'getCommand', async (req) => {
        const { id } = req.params as { id: string };
        const found = repos.commands.get(id);
        const session = sessionOf(req);
        // The history of a removed device stays with its network's admins.
        const visible = (deviceId: string) =>
          repos.devices.networkIdOf(deviceId) !== undefined
            ? access.canSeeDevice(session, deviceId)
            : access.managedNetworkIds(session).has(repos.commands.networkOf(id) ?? '');
        const command =
          found && visible(found.deviceId) && access.canReadCommand(session, found)
            ? found
            : undefined;
        if (!command)
          throw new NexusError('NOT_FOUND', `Command ${id} not found`, { commandId: id });
        return command;
      });
    },
  };
}
