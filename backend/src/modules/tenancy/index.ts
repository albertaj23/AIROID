/**
 * Networks (contract 2.2.0):
 *   anyone signed in:  listNetworks, removeNetworkMember (yourself), createNetwork (with a hub
 *                      code; the hub owner needs none), previewJoinCode, joinNetwork
 *   network admins:    updateNetwork, deleteNetwork, listNetworkMembers, updateNetworkMember,
 *                      removeNetworkMember, getJoinCode, createJoinCode, revokeJoinCode
 *   hub owner:         listHubNetworks, addHubNetworkAdmin, listHubCodes, createHubCode,
 *                      revokeHubCode
 * Membership and role changes publish `access.updated`, so live views are recomputed at once.
 *
 * Access codes (ADR-0016): every bad code gets the same answer; an address gets 10 tries a minute
 * and an account 10 wrong codes an hour; a code is checked, used and acted on in one transaction.
 * A code is never logged.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  AddNetworkAdminRequest,
  CreateNetworkRequest,
  CreateNetworkResponse,
  DeleteNetworkRequest,
  HubNetwork,
  HubNetworkList,
  HubCodeList,
  IssuedHubCode,
  IssuedJoinCode,
  JoinCodeRequest,
  JoinCodeStatus,
  JoinPreview,
  MakeJoinCodeRequest,
  Network,
  NetworkMembership,
  NetworkList,
  NetworkMember,
  NetworkMemberList,
  UpdateNetworkMemberRequest,
  UpdateNetworkRequest,
} from '@nexus/contracts';
import { NexusError, notAvailable } from '../../core/errors.js';
import { createAttemptLimiter } from '../../core/limiter.js';
import type { AccessCodeRecord, NetworkMemberRecord } from '../../core/repositories.js';
import type { MasterKey } from '../../core/secretKey.js';
import type { ModuleDeps, NexusModule } from '../../server/deps.js';
import { clientIp, route } from '../../server/http.js';
import { createAccess, sessionOf } from '../access/index.js';
import { createAccessCodes, type IssuedCode } from './codes.js';
import { createNetwork } from './home.js';

export { createNetwork, joinHome, EVERYONE } from './home.js';

/** The one answer for every code that cannot be used. */
export const INVALID_CODE = 'This code is not valid or has expired';
/** N10: how many networks an account may administer and still create another. */
export const MAX_NETWORKS_PER_ACCOUNT = 3;
export const CODE_TRIES_PER_ADDRESS = { max: 10, windowMs: 60_000 };
export const WRONG_CODES_PER_ACCOUNT = { max: 10, windowMs: 60 * 60_000 };

export function createTenancyModule(deps: ModuleDeps, collab: { master: MasterKey }): NexusModule {
  const { repos, bus, clock, ids, log } = deps;
  const access = createAccess(repos);
  const codes = createAccessCodes({ repos, master: collab.master, clock, ids });
  const tries = createAttemptLimiter({ clock, ...CODE_TRIES_PER_ADDRESS });
  const wrongCodes = createAttemptLimiter({ clock, ...WRONG_CODES_PER_ACCOUNT });

  /**
   * Called before a code is looked at, with nothing awaited until it has been, so parallel requests
   * cannot overshoot. A locked account is refused without using up its address's tries: one
   * person's mistakes don't lock out the others behind the same address. `clientIp` says which
   * address: X-Forwarded-For changes nothing.
   */
  const takeTry = (req: FastifyRequest, reply: FastifyReply) => {
    const address = clientIp(req);
    const wait = wrongCodes.retryAfterMs(sessionOf(req).user.id) || tries.retryAfterMs(address);
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      reply.header('retry-after', seconds);
      throw new NexusError('RATE_LIMITED', `Too many requests; retry in ${seconds} s`);
    }
    tries.record(address);
  };
  /** Online, making or joining a network needs an address someone has proved is theirs. */
  const requireProvenAccount = (req: FastifyRequest) => {
    const session = sessionOf(req);
    const { id } = session.user;
    if (!deps.config.hosted || access.isHubAdmin(session)) return;
    if (repos.users.get(id)?.email || repos.googleIdentities.findByUser(id)) return;
    throw new NexusError(
      'CONFLICT',
      'Confirm your email address, or link Google, before you create or join a network',
      { reason: 'email_unverified' },
    );
  };
  const invalidCode = () => new NexusError('FORBIDDEN', INVALID_CODE);
  const wrongCode = (userId: string) => {
    wrongCodes.record(userId);
    return invalidCode();
  };
  /** The session was checked before the body arrived: check the account again inside the write. */
  const requireActive = (userId: string) => {
    if (repos.users.get(userId)?.status !== 'active')
      throw new NexusError('UNAUTHENTICATED', 'Session expired or invalid');
  };
  const requireRoomForNetwork = (userId: string) => {
    const administered = repos.networks
      .membershipsOf(userId)
      .filter((m) => m.role === 'admin' && m.status === 'active').length;
    if (administered >= MAX_NETWORKS_PER_ACCOUNT)
      throw new NexusError(
        'CONFLICT',
        `An account can administer at most ${MAX_NETWORKS_PER_ACCOUNT} networks`,
        { reason: 'network_limit' },
      );
  };

  const joinCodeView = (c: AccessCodeRecord) => ({
    createdAt: c.createdAt,
    expiresAt: c.expiresAt,
    maxUses: c.maxUses,
    usesLeft: c.maxUses - c.uses,
  });
  const issuedJoinCode = ({ record, code }: IssuedCode): IssuedJoinCode => ({
    ...joinCodeView(record),
    code,
  });
  const hubCodeView = (c: AccessCodeRecord) => ({
    id: c.id,
    createdAt: c.createdAt,
    expiresAt: c.expiresAt,
  });

  const params = (req: FastifyRequest) => req.params as { id: string; userId: string };
  const notFound = (id: string) =>
    new NexusError('NOT_FOUND', `Network ${id} not found`, { networkId: id });
  const memberNotFound = (userId: string) =>
    new NexusError('NOT_FOUND', `Member ${userId} not found`, { userId });
  const changed = (userIds: string[]) => {
    if (userIds.length > 0) bus.publish({ type: 'access.updated', userIds, at: clock.nowIso() });
  };
  const memberIds = (networkId: string) => repos.networks.members(networkId).map((m) => m.userId);

  const view = (m: NetworkMemberRecord): NetworkMember => {
    const user = repos.users.get(m.userId)!;
    return {
      userId: m.userId,
      username: user.username,
      role: m.role,
      status: m.status,
      joinedAt: m.joinedAt,
      canSeeActivity: m.canSeeActivity,
    };
  };

  /** ADR-0020: a change to who may see activity is kept in account activity. */
  const recordActivityChange = (userId: string, actorId: string) =>
    repos.accountEvents.append({
      id: ids.next('event'),
      type: 'network.activity_access_changed',
      userId,
      username: repos.users.get(userId)!.username,
      ...(actorId !== userId ? { actorId } : {}),
      timestamp: clock.nowIso(),
    });

  /** An admin who can actually sign in. */
  const activeAdmin = (m: NetworkMemberRecord) =>
    m.role === 'admin' && m.status === 'active' && repos.users.get(m.userId)?.status === 'active';
  const lastAdminGuard = (target: NetworkMemberRecord) => {
    if (!activeAdmin(target)) return;
    const others = repos.networks
      .members(target.networkId)
      .some((m) => m.userId !== target.userId && activeAdmin(m));
    if (!others)
      throw new NexusError('CONFLICT', 'A network needs an admin: name another one first', {
        networkId: target.networkId,
      });
  };

  const hubView = (n: Network): HubNetwork => {
    const members = repos.networks.members(n.id).filter((m) => m.status === 'active');
    return {
      ...n,
      admins: members
        .filter((m) => m.role === 'admin')
        .map((m) => {
          const user = repos.users.get(m.userId)!;
          return {
            userId: m.userId,
            username: user.username,
            disabled: user.status === 'disabled',
          };
        }),
      memberCount: members.length,
      deviceCount: repos.devices.list().filter((d) => d.networkId === n.id).length,
    };
  };

  const adminsOf = (networkId: string) => repos.networks.members(networkId).filter(activeAdmin);
  /** The network a join code is for, if the code can be used. */
  const joinTarget = (typed: string) => {
    const record = codes.find('join', typed);
    const network = record && repos.networks.get(record.networkId!);
    return record && network ? { record, network } : undefined;
  };

  return {
    name: 'tenancy',
    routes: (scope) => {
      route(scope, 'listNetworks', async (req): Promise<NetworkList> => {
        const mine = new Map(
          repos.networks.membershipsOf(sessionOf(req).user.id).map((m) => [m.networkId, m]),
        );
        return {
          items: repos.networks.list().flatMap((n) => {
            const m = mine.get(n.id);
            const canSeeActivity = access.canSeeActivity(sessionOf(req), n.id);
            return m ? [{ ...n, role: m.role, status: m.status, canSeeActivity }] : [];
          }),
        };
      });

      route(scope, 'createNetwork', async (req, reply): Promise<CreateNetworkResponse> => {
        const { name, hubCode } = req.body as CreateNetworkRequest;
        const session = sessionOf(req);
        const me = session.user.id;
        const owner = access.isHubAdmin(session);
        if (!owner) {
          // Before the code, so this answer says nothing about it.
          requireProvenAccount(req);
          requireRoomForNetwork(me);
          if (hubCode === undefined) throw invalidCode();
          takeTry(req, reply);
        }
        const made = repos.transaction(() => {
          requireActive(me);
          if (!owner) {
            requireRoomForNetwork(me);
            const record = codes.find('hub', hubCode!);
            if (!record || !codes.use(record.id)) return undefined;
          }
          const network = createNetwork(deps, { name, adminId: me });
          return { network, joinCode: issuedJoinCode(codes.issueJoin(network.id, me)) };
        });
        if (!made) throw wrongCode(me);
        log.info({ networkId: made.network.id, actorId: me }, 'network created');
        changed([me]);
        reply.code(201);
        return made;
      });

      route(scope, 'previewJoinCode', async (req, reply): Promise<JoinPreview> => {
        const { code } = req.body as JoinCodeRequest;
        takeTry(req, reply);
        const target = joinTarget(code);
        if (!target) throw wrongCode(sessionOf(req).user.id);
        return {
          networkName: target.network.name,
          admins: adminsOf(target.network.id).map((m) => repos.users.get(m.userId)!.username),
          approveJoins: target.network.approveJoins,
        };
      });

      route(scope, 'joinNetwork', async (req, reply): Promise<NetworkMembership> => {
        const { code } = req.body as JoinCodeRequest;
        const me = sessionOf(req).user.id;
        requireProvenAccount(req);
        takeTry(req, reply);
        const joined = repos.transaction(() => {
          requireActive(me);
          const target = joinTarget(code);
          if (!target) return undefined;
          const { network, record } = target;
          // Already in, or already asking: nothing changes and no use is counted.
          const current = repos.networks.member(network.id, me);
          if (current) return { network, member: current, added: false };
          if (!codes.use(record.id)) return undefined;
          const member = repos.networks.putMember({
            networkId: network.id,
            userId: me,
            role: 'member',
            status: network.approveJoins ? 'pending' : 'active',
            at: clock.nowIso(),
          });
          return { network, member, added: true };
        });
        if (!joined) throw wrongCode(me);
        const { network, member, added } = joined;
        if (added) {
          log.info({ networkId: network.id, userId: me, status: member.status }, 'network joined');
          changed([me, ...adminsOf(network.id).map((m) => m.userId)]);
        }
        return { id: network.id, name: network.name, role: member.role, status: member.status };
      });

      route(
        scope,
        'getJoinCode',
        async (req): Promise<JoinCodeStatus> => {
          const { id } = params(req);
          access.requireManageNetwork(sessionOf(req), id);
          const [record] = repos.accessCodes.listUsable('join', clock.nowIso(), id);
          return record ? { joinCode: joinCodeView(record) } : {};
        },
        { access },
      );

      route(
        scope,
        'createJoinCode',
        async (req, reply): Promise<IssuedJoinCode> => {
          const { id } = params(req);
          const session = sessionOf(req);
          access.requireManageNetwork(session, id);
          const issued = codes.issueJoin(id, session.user.id, req.body as MakeJoinCodeRequest);
          log.info(
            { networkId: id, codeId: issued.record.id, actorId: session.user.id },
            'join code made',
          );
          reply.code(201);
          return issuedJoinCode(issued);
        },
        { access },
      );

      route(
        scope,
        'revokeJoinCode',
        async (req, reply) => {
          const { id } = params(req);
          access.requireManageNetwork(sessionOf(req), id);
          if (repos.accessCodes.revokeForNetwork(id, clock.nowIso()) > 0)
            log.info({ networkId: id, actorId: req.auth?.user.id }, 'join code revoked');
          return reply.code(204).send();
        },
        { access },
      );

      route(scope, 'listHubCodes', async (): Promise<HubCodeList> => ({
        items: repos.accessCodes.listUsable('hub', clock.nowIso()).map(hubCodeView),
      }));

      route(scope, 'createHubCode', async (req, reply): Promise<IssuedHubCode> => {
        const { record, code } = codes.issueHub(sessionOf(req).user.id);
        log.info({ codeId: record.id, actorId: record.createdBy }, 'hub code made');
        reply.code(201);
        return { ...hubCodeView(record), code };
      });

      route(scope, 'revokeHubCode', async (req, reply) => {
        const { id } = params(req);
        const found = repos.accessCodes.get(id);
        if (found?.kind !== 'hub' || !repos.accessCodes.revoke(id, clock.nowIso()))
          throw new NexusError('NOT_FOUND', `Hub code ${id} not found`, { codeId: id });
        log.info({ codeId: id, actorId: req.auth?.user.id }, 'hub code revoked');
        return reply.code(204).send();
      });

      route(
        scope,
        'updateNetwork',
        async (req) => {
          const { id } = params(req);
          const session = sessionOf(req);
          access.requireManageNetwork(session, id);
          const { name, approveJoins, activityAccess } = req.body as UpdateNetworkRequest;
          const network = repos.transaction(() => {
            const was = repos.networks.get(id)?.activityAccess;
            const updated = repos.networks.update(
              id,
              {
                ...(name !== undefined ? { name } : {}),
                ...(approveJoins !== undefined ? { approveJoins } : {}),
                ...(activityAccess !== undefined ? { activityAccess } : {}),
              },
              clock.nowIso(),
            );
            if (updated && activityAccess !== undefined && activityAccess !== was)
              recordActivityChange(session.user.id, session.user.id);
            return updated;
          });
          if (!network) throw notFound(id);
          changed(memberIds(id));
          return network;
        },
        { access },
      );

      route(
        scope,
        'deleteNetwork',
        async (req, reply) => {
          const { id } = params(req);
          access.requireManageNetwork(sessionOf(req), id);
          const { name } = req.body as DeleteNetworkRequest;
          const members = repos.transaction(() => {
            const network = repos.networks.get(id);
            if (!network) throw notFound(id);
            if (name !== network.name)
              throw new NexusError('VALIDATION_FAILED', 'The name does not match this network', {
                field: 'name',
              });
            const ids = memberIds(id);
            repos.networks.delete(id); // CONFLICT while it has devices
            return ids;
          });
          log.info({ networkId: id, actorId: req.auth?.user.id }, 'network deleted');
          changed(members);
          return reply.code(204).send();
        },
        { access },
      );

      route(
        scope,
        'listNetworkMembers',
        async (req): Promise<NetworkMemberList> => {
          const { id } = params(req);
          access.requireManageNetwork(sessionOf(req), id);
          return { items: repos.networks.members(id).map(view) };
        },
        { access },
      );

      route(
        scope,
        'updateNetworkMember',
        async (req) => {
          const { id, userId } = params(req);
          const session = sessionOf(req);
          access.requireManageNetwork(session, id);
          const body = req.body as UpdateNetworkMemberRequest;
          const member = repos.transaction(() => {
            const current = repos.networks.member(id, userId);
            if (!current) throw memberNotFound(userId);
            if (body.role === 'member') lastAdminGuard(current);
            const updated = repos.networks.putMember({
              networkId: id,
              userId,
              role: body.role ?? current.role,
              status: body.status ?? current.status,
              ...(body.canSeeActivity !== undefined ? { canSeeActivity: body.canSeeActivity } : {}),
              at: clock.nowIso(),
            });
            if (updated.canSeeActivity !== current.canSeeActivity)
              recordActivityChange(userId, session.user.id);
            return updated;
          });
          log.info(
            { networkId: id, userId, role: member.role, actorId: req.auth?.user.id },
            'network member changed',
          );
          changed([userId]);
          return view(member);
        },
        { access },
      );

      route(scope, 'removeNetworkMember', async (req, reply) => {
        const { id, userId } = params(req);
        const session = sessionOf(req);
        const self = userId === session.user.id;
        if (!self) access.requireManageNetwork(session, id);
        repos.transaction(() => {
          const current = repos.networks.member(id, userId);
          if (!current) throw self ? notFound(id) : memberNotFound(userId);
          lastAdminGuard(current);
          repos.networks.removeMember(id, userId);
          // They may know the join code: being removed must not be undone by typing it again.
          if (!self) repos.accessCodes.revokeForNetwork(id, clock.nowIso());
        });
        log.info({ networkId: id, userId, actorId: session.user.id }, 'network member removed');
        changed([userId]);
        return reply.code(204).send();
      });

      // Home bridges (2.4.0): not built yet (DEV-001). The object is still checked first.
      for (const op of ['listBridges', 'createBridge', 'revokeBridge'] as const)
        route(
          scope,
          op,
          async (req) => {
            access.requireManageNetwork(sessionOf(req), params(req).id);
            throw notAvailable();
          },
          { access },
        );

      route(scope, 'listHubNetworks', async (): Promise<HubNetworkList> => ({
        items: repos.networks.list().map(hubView),
      }));

      route(scope, 'addHubNetworkAdmin', async (req) => {
        const { id } = params(req);
        const { userId } = req.body as AddNetworkAdminRequest;
        const network = repos.transaction(() => {
          const found = repos.networks.get(id);
          if (!found) throw notFound(id);
          const has = repos.networks
            .members(id)
            .some(
              (m) =>
                m.role === 'admin' &&
                m.status === 'active' &&
                repos.users.get(m.userId)?.status !== 'disabled',
            );
          if (has)
            throw new NexusError('CONFLICT', 'This network still has an admin', { networkId: id });
          const user = repos.users.get(userId);
          if (!user)
            throw new NexusError('VALIDATION_FAILED', `Unknown user id: ${userId}`, { userId });
          if (user.status === 'disabled')
            throw new NexusError('VALIDATION_FAILED', 'That account is disabled', { userId });
          repos.networks.putMember({
            networkId: id,
            userId,
            role: 'admin',
            status: 'active',
            at: clock.nowIso(),
          });
          return found;
        });
        log.info(
          { networkId: id, userId, actorId: req.auth?.user.id },
          'network admin named by the hub owner',
        );
        changed([userId]);
        return hubView(network);
      });
    },
  };
}
