/**
 * TST-003: the REST surface as the security sweep sees it, derived from contracts ROUTES only, so
 * a route added to the contract is swept without touching the tests (NFR-SEC-01/03/05).
 *
 *   for (const r of protectedRoutes()) request(r.method, concretePath(r))  // expect 401
 *
 * Path parameters are filled with well-formed ids that the route's own params schema accepts
 * (unknown ids: the handler answers 404 once auth passes). Pass `ids` to target real objects.
 */
import { API_PREFIX, ID_PREFIX, ROUTES, errorStatusesFor, type RouteDef } from '@nexus/contracts';

export const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** A well-formed id of each kind that names nothing (ULID body of a fixed, valid pattern). */
export const SAMPLE_IDS: Record<string, string> = Object.fromEntries(
  Object.entries(ID_PREFIX).map(([kind, prefix]) => [kind, `${prefix}_01JF8Z3W5Q9V2K7M4N6P8R0001`]),
);

export const publicRoutes = (): RouteDef[] => ROUTES.filter((r) => !r.auth);
export const protectedRoutes = (): RouteDef[] => ROUTES.filter((r) => r.auth);
export const bodyRoutes = (): RouteDef[] => ROUTES.filter((r) => r.body !== undefined);
export const queryRoutes = (): RouteDef[] => ROUTES.filter((r) => r.query !== undefined);
export const paramRoutes = (): RouteDef[] => ROUTES.filter((r) => r.params !== undefined);
export const isWrite = (r: RouteDef): boolean => WRITE_METHODS.has(r.method);

/** `:name` segments of a route path, in order. */
export const pathParamNames = (r: RouteDef): string[] =>
  [...r.path.matchAll(/:([A-Za-z_]\w*)/g)].map((m) => m[1]!);

/**
 * The id kind a route parameter takes (device, group, …), found by asking the route's params
 * schema which sample id it accepts. Throws for a parameter no id kind satisfies, so a new kind of
 * parameter fails loudly instead of being swept with a value that never reaches auth.
 */
export function paramKind(r: RouteDef, name: string): string {
  for (const [kind, sample] of Object.entries(SAMPLE_IDS)) {
    const probe = Object.fromEntries(
      pathParamNames(r).map((n) => [n, n === name ? sample : undefined]),
    );
    const res = r.params?.safeParse(probe);
    if (res?.success) return kind;
    // Other params of the route may fail; only look at issues for this one.
    if (res && !res.error.issues.some((i) => i.path[0] === name)) return kind;
  }
  throw new Error(`${r.operationId}: no id kind matches path parameter :${name}`);
}

/**
 * `/api/v1/devices/dev_…/commands` for `/devices/:id/commands`. `ids` maps a kind (device, group,
 * command, candidate) or a parameter name to the value to use; raw values are inserted as given
 * (callers encode them when they mean to).
 */
export function concretePath(r: RouteDef, ids: Record<string, string> = {}): string {
  let p = r.path;
  for (const name of pathParamNames(r)) {
    const kind = paramKind(r, name);
    p = p.replace(`:${name}`, ids[name] ?? ids[kind] ?? SAMPLE_IDS[kind]!);
  }
  return `${API_PREFIX}${p}`;
}

/** Every status the contract allows a route to answer, success and error (never 500 in tests). */
export function allowedStatuses(r: RouteDef): Set<number> {
  const s = new Set<number>([...Object.keys(r.responses).map(Number), ...errorStatusesFor(r)]);
  // A wrong login is 401 (API_GUIDE "Rules"); errorStatusesFor only adds 401 for auth routes, so
  // the generated OpenAPI omits it for login (finding TST-003-F6).
  if (r.operationId === 'login') s.add(401);
  s.delete(500);
  return s;
}

/** Label used in assertion messages. */
export const describeRoute = (r: RouteDef): string => `${r.operationId} ${r.method} ${r.path}`;
