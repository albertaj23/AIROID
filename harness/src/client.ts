/**
 * A small typed HTTP client for the hub, used by the smoke test (black box: it talks HTTP exactly
 * like the real clients do, ADR-0003):
 *  - android style: `POST /auth/login {clientType:"android"}` returns a token; it is sent as
 *    `Authorization: Bearer <token>`;
 *  - web style: the session arrives as the HttpOnly `nexus_session` cookie; it is captured from
 *    `set-cookie`, resent as `Cookie`, and state-changing requests carry a matching `Origin`
 *    (as a browser would send).
 *
 * Every response is parsed with the contract schema the caller gives. A non-2xx answer throws a
 * `HubError` carrying `{status, code}`; a body that does not match the contract throws a
 * `HubError` of kind "contract".
 */
import {
  API_PREFIX,
  ErrorResponse,
  LoginResponse,
  SESSION_COOKIE,
  type ClientType,
} from '@nexus/contracts';

/** Anything with a zod-like `parse` (all contract schemas qualify). */
export interface Parser<T> {
  parse(input: unknown): T;
}

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

const STATE_CHANGING = new Set<Method>(['POST', 'PATCH', 'PUT', 'DELETE']);

export class HubError extends Error {
  constructor(
    /** "http": the hub answered with an error; "contract": a body violated the contract. */
    readonly kind: 'http' | 'contract',
    readonly method: Method,
    readonly path: string,
    readonly status: number,
    /** The contract error code (`error.code`), when the body is a valid ErrorResponse. */
    readonly code: string | undefined,
    message: string,
    readonly body: unknown,
    cause?: unknown,
  ) {
    super(
      `${method} ${path} -> ${status}${code ? ` ${code}` : ''}: ${message}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = 'HubError';
  }
}

/** One cookie as received in `set-cookie`. Attribute names are lower-cased. */
export interface StoredCookie {
  name: string;
  value: string;
  attributes: Record<string, string | true>;
}

/** Parses one `set-cookie` header value (RFC 6265 §5.2, the parts a test needs). */
export function parseSetCookie(header: string): StoredCookie | undefined {
  const [pair, ...attrs] = header.split(';');
  const eq = pair?.indexOf('=') ?? -1;
  if (!pair || eq <= 0) return undefined;
  const attributes: Record<string, string | true> = {};
  for (const a of attrs) {
    const i = a.indexOf('=');
    const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase();
    if (k) attributes[k] = i < 0 ? true : a.slice(i + 1).trim();
  }
  return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), attributes };
}

/** True when a received cookie tells the client to drop it (Max-Age <= 0, past Expires, empty). */
function isDeletion(c: StoredCookie): boolean {
  const maxAge = c.attributes['max-age'];
  if (typeof maxAge === 'string' && Number(maxAge) <= 0) return true;
  const expires = c.attributes['expires'];
  if (typeof expires === 'string' && new Date(expires).getTime() <= Date.now()) return true;
  return c.value === '';
}

export interface RequestOptions<T> {
  body?: unknown;
  /** Contract schema for the success body; omit (or null) for 204 responses. */
  schema?: Parser<T> | null;
  /**
   * Extra headers; they override the defaults (e.g. a foreign Origin for a CSRF check).
   * `undefined` removes a default header (e.g. `{ origin: undefined }`).
   */
  headers?: Record<string, string | undefined>;
  /** Skip the session (send neither Bearer nor cookie). */
  anonymous?: boolean;
}

export interface HubResponse<T> {
  status: number;
  data: T;
  headers: Headers;
}

export interface Credentials {
  username: string;
  password: string;
}

export class HubClient {
  /** Bearer token (android style). */
  token: string | undefined;
  /** Cookie jar (web style), by name. */
  readonly cookies = new Map<string, StoredCookie>();
  readonly origin: string;

  constructor(readonly baseUrl: string) {
    this.origin = new URL(baseUrl).origin;
  }

  /** The session cookie as last set by the hub, with its attributes. */
  get sessionCookie(): StoredCookie | undefined {
    return this.cookies.get(SESSION_COOKIE);
  }

  /**
   * Logs in as `clientType`. Android: keeps the returned token for Bearer auth. Web: requires the
   * session cookie and no token in the body (ADR-0003).
   */
  async login(creds: Credentials, clientType: ClientType): Promise<LoginResponse> {
    const res = await this.request('POST', '/auth/login', {
      body: { ...creds, clientType },
      schema: LoginResponse,
      anonymous: true,
    });
    const body = res.data;
    if (clientType === 'android') {
      if (!body.token)
        throw this.contract(
          'POST',
          '/auth/login',
          res.status,
          'android login returned no token',
          body,
        );
      this.token = body.token;
    } else {
      if (body.token !== undefined)
        throw this.contract(
          'POST',
          '/auth/login',
          res.status,
          'web login exposed a token in the body',
          body,
        );
      if (!this.sessionCookie)
        throw this.contract(
          'POST',
          '/auth/login',
          res.status,
          `web login set no ${SESSION_COOKIE} cookie`,
          body,
        );
    }
    return body;
  }

  /** Ends the session on the hub (the local credentials are kept, so a later 401 can be checked). */
  async logout(): Promise<void> {
    await this.request('POST', '/auth/logout', { schema: null });
  }

  get<T>(path: string, schema: Parser<T>, opts: Omit<RequestOptions<T>, 'schema' | 'body'> = {}) {
    return this.request('GET', path, { ...opts, schema }).then((r) => r.data);
  }
  post<T>(path: string, body: unknown, schema: Parser<T> | null, opts: RequestOptions<T> = {}) {
    return this.request('POST', path, { ...opts, body, schema }).then((r) => r.data);
  }
  patch<T>(path: string, body: unknown, schema: Parser<T>, opts: RequestOptions<T> = {}) {
    return this.request('PATCH', path, { ...opts, body, schema }).then((r) => r.data);
  }
  put<T>(path: string, body: unknown, schema: Parser<T>, opts: RequestOptions<T> = {}) {
    return this.request('PUT', path, { ...opts, body, schema }).then((r) => r.data);
  }
  delete(path: string, opts: RequestOptions<undefined> = {}) {
    return this.request('DELETE', path, { ...opts, schema: null }).then(() => undefined);
  }

  /**
   * Sends one request to `${API_PREFIX}${path}`. 2xx: the body is parsed with `schema` (null =
   * no body expected). Otherwise a `HubError` with the status and contract error code is thrown.
   */
  async request<T>(
    method: Method,
    path: string,
    opts: RequestOptions<T> = {},
  ): Promise<HubResponse<T>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    if (!opts.anonymous) {
      if (this.token) headers.authorization = `Bearer ${this.token}`;
      if (this.cookies.size) {
        headers.cookie = [...this.cookies.values()].map((c) => `${c.name}=${c.value}`).join('; ');
        // A browser sends Origin on same-origin state-changing requests; the hub checks it.
        if (STATE_CHANGING.has(method)) headers.origin = this.origin;
      }
    }
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      const key = k.toLowerCase();
      if (v === undefined) delete headers[key];
      else headers[key] = v;
    }

    const res = await fetch(`${this.baseUrl}${API_PREFIX}${path}`, {
      method,
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    this.capture(res.headers);
    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
    }

    if (!res.ok) {
      const err = ErrorResponse.safeParse(json);
      if (!err.success)
        throw new HubError(
          'contract',
          method,
          path,
          res.status,
          undefined,
          `error body is not an ErrorResponse: ${text.slice(0, 200)}`,
          json,
        );
      throw new HubError(
        'http',
        method,
        path,
        res.status,
        err.data.error.code,
        err.data.error.message,
        json,
      );
    }
    if (opts.schema == null) {
      if (text)
        throw this.contract(
          method,
          path,
          res.status,
          `expected no body, got ${text.slice(0, 200)}`,
          json,
        );
      return { status: res.status, data: undefined as T, headers: res.headers };
    }
    try {
      return { status: res.status, data: opts.schema.parse(json), headers: res.headers };
    } catch (e) {
      throw this.contract(
        method,
        path,
        res.status,
        `response violates the contract: ${e instanceof Error ? e.message : String(e)}`,
        json,
        e,
      );
    }
  }

  private capture(headers: Headers) {
    for (const raw of headers.getSetCookie()) {
      const c = parseSetCookie(raw);
      if (!c) continue;
      if (isDeletion(c)) this.cookies.delete(c.name);
      else this.cookies.set(c.name, c);
    }
  }

  private contract(
    method: Method,
    path: string,
    status: number,
    message: string,
    body: unknown,
    cause?: unknown,
  ) {
    return new HubError('contract', method, path, status, undefined, message, body, cause);
  }
}

/**
 * Awaits a request that must fail with an HTTP error and returns the error.
 * Throws if it succeeds, or if it fails for another reason (network, contract violation).
 */
export async function expectHubError(
  p: Promise<unknown>,
  expected?: { status?: number; code?: string },
): Promise<HubError> {
  let value: unknown;
  try {
    value = await p;
  } catch (e) {
    if (!(e instanceof HubError) || e.kind !== 'http') throw e;
    if (expected?.status !== undefined && e.status !== expected.status)
      throw new Error(`expected ${expected.status}, got ${e.message}`, { cause: e });
    if (expected?.code !== undefined && e.code !== expected.code)
      throw new Error(`expected ${expected.code}, got ${e.message}`, { cause: e });
    return e;
  }
  throw new Error(
    `expected an error${expected ? ` ${JSON.stringify(expected)}` : ''}, got success: ${JSON.stringify(value)?.slice(0, 200)}`,
  );
}
