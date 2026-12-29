/**
 * TST-003: fast-check generators and oracles for fuzzing the hub's inputs (NFR-SEC-03).
 *
 * Shared by the in-process suites (backend/tests/integration/security) and the black-box suites
 * (harness/tests/security). Every property runs with FUZZ_SEED, so a failure reproduces exactly.
 *
 * The oracle is the contract: a body the route's zod schema rejects must get 400 VALIDATION_FAILED
 * and change nothing; a body it accepts may get any status the contract lists for the route
 * (never 500), and a 4xx must carry the ErrorResponse envelope.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import { ClientMessage, ErrorResponse, ID_PREFIX, registry, type RouteDef } from '@nexus/contracts';
import { allowedStatuses } from './routes.js';

/** Fixed seed for every security property (stable across runs; change it only on purpose). */
export const FUZZ_SEED = 0x7e5003;

export const fuzzParams = (numRuns: number) => ({ seed: FUZZ_SEED, numRuns, endOnFailure: true });

// ---------------------------------------------------------------- raw JSON text

/** A JSON-ish token written verbatim (NaN, Infinity, 1e999, -0 are not expressible otherwise). */
export class RawToken {
  constructor(readonly text: string) {}
}

/**
 * JSON.stringify with two additions: RawToken values are written verbatim, and own `__proto__`
 * keys (created with defineProperty) are written like any other key.
 */
export function toJsonText(v: unknown): string {
  if (v instanceof RawToken) return v.text;
  if (Array.isArray(v)) return `[${v.map(toJsonText).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const parts = Object.keys(v).map(
      (k) => `${JSON.stringify(k)}:${toJsonText((v as Record<string, unknown>)[k])}`,
    );
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Sets `key` as an own enumerable property, including `__proto__`. */
export function setOwn(obj: Record<string, unknown>, key: string, value: unknown) {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Deep copy that keeps own `__proto__` keys and RawToken leaves. */
export function clone<T>(v: T): T {
  if (v instanceof RawToken || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(clone) as T;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) setOwn(out, k, clone((v as Record<string, unknown>)[k]));
  return out as T;
}

/** `[a,[b,[c…]]]` / `{"a":{"a":…}}` nested `depth` levels, as text (cheap at any depth). */
export const nestedText = (depth: number, kind: 'array' | 'object'): string =>
  kind === 'array'
    ? `${'['.repeat(depth)}${']'.repeat(depth)}`
    : `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;

// ---------------------------------------------------------------- arbitraries

export const PROTO_KEYS = [
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  '__defineGetter__',
] as const;

/** Strings that tend to break things: unicode, controls, lone surrogates, injections, huge. */
export const hostileString: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: 'grapheme', maxLength: 70 }) },
  { weight: 2, arbitrary: fc.string({ unit: 'binary', maxLength: 70 }) },
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      '',
      ' ',
      '   padded   ',
      '\u0000',
      'nul\u0000byte',
      '\r\nInjected-Header: 1',
      '../../../../etc/passwd',
      '..\\..\\windows\\win.ini',
      "' OR 1=1 --",
      '"; DROP TABLE devices; --',
      '<script>alert(1)</script>',
      '${7*7}{{7*7}}',
      '\u202eRTL override',
      '\ud800',
      '\udfff\ud800',
      '\uffff\ufffe',
      'Ж'.repeat(64),
      '𝕏'.repeat(64),
      'e\u0301'.repeat(40),
      'a'.repeat(64),
      'a'.repeat(65),
      'a'.repeat(257),
      ...PROTO_KEYS,
    ),
  },
  { weight: 1, arbitrary: fc.integer({ min: 1_000, max: 200_000 }).map((n) => 'x'.repeat(n)) },
);

/** Numbers at the edges; RawToken for values JSON cannot spell (the parser must reject NaN). */
export const edgyNumber: fc.Arbitrary<number | RawToken> = fc.oneof(
  fc.constantFrom(
    0,
    -1,
    1,
    0.5,
    -0.5,
    1e21,
    1e308,
    -1e308,
    5e-324,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER + 2,
    Number.MIN_SAFE_INTEGER - 2,
    2 ** 31,
    2 ** 63,
  ),
  fc.constantFrom(
    new RawToken('-0'),
    new RawToken('-0.0'),
    new RawToken('1e999'),
    new RawToken('-1e999'),
    new RawToken('NaN'),
    new RawToken('Infinity'),
    new RawToken('-Infinity'),
    new RawToken('0x10'),
    new RawToken('01'),
    new RawToken('1.'),
    new RawToken('+1'),
  ),
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
);

export const hostileKey: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...PROTO_KEYS, '', ' ', 'extra', 'a'.repeat(65), '\u0000', 'name '),
  fc.string({ unit: 'grapheme', maxLength: 12 }),
);

/** Any JSON value built from the hostile leaves, up to a few levels deep. */
export const hostileJson: fc.Arbitrary<unknown> = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    hostileString,
    edgyNumber,
    fc.boolean(),
    fc.constant(null),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.array(fc.tuple(hostileKey, tie('value')), { maxLength: 4 }).map((entries) => {
      const o: Record<string, unknown> = {};
      for (const [k, v] of entries) setOwn(o, k, v);
      return o;
    }),
  ),
})).value;

// ---------------------------------------------------------------- fixtures

const FIXTURES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'contracts',
  'fixtures',
);

/** Registry id of a contract schema (e.g. "CreateDeviceRequest"), if it is named. */
export const schemaId = (schema: unknown): string | undefined =>
  registry.get(schema as Parameters<typeof registry.get>[0])?.id;

function fixtures(kind: 'valid' | 'invalid', id: string): unknown[] {
  const dir = path.join(FIXTURES, kind);
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(`${id}.`) && f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as unknown);
}

const ID_RE = new RegExp(`^(${Object.values(ID_PREFIX).join('|')})_[0-9A-HJKMNP-TV-Z]{26}$`);

/** Replaces every well-formed id in `v` by the real id of the same prefix in `ids`, if any. */
export function withRealIds<T>(v: T, ids: Record<string, string>): T {
  if (typeof v === 'string') {
    const m = ID_RE.exec(v);
    return (m && ids[m[1]!] ? ids[m[1]!] : v) as T;
  }
  if (Array.isArray(v)) return v.map((x) => withRealIds(x, ids)) as T;
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) setOwn(out, k, withRealIds(x, ids));
    return out as T;
  }
  return v;
}

/**
 * Valid example bodies for a route: the contract fixtures for its body schema
 * (`contracts/fixtures/valid/<SchemaId>.*.json`), with ids replaced by real ones (by prefix:
 * `{ grp: 'grp_…', dev: 'dev_…' }`). Throws when a body route has no fixture, so a new route
 * cannot silently escape the fuzzer.
 */
export function validBodies(r: RouteDef, ids: Record<string, string> = {}): unknown[] {
  const id = schemaId(r.body);
  const found = id ? fixtures('valid', id) : [];
  if (!found.length) throw new Error(`${r.operationId}: no valid fixture for body schema ${id}`);
  const valid = found.filter((b) => r.body!.safeParse(b).success);
  return valid.map((b) => withRealIds(b, ids));
}

/** The contract's invalid fixtures for a route's body schema (may be empty). */
export const invalidFixtureBodies = (r: RouteDef): unknown[] => {
  const id = schemaId(r.body);
  return id ? fixtures('invalid', id) : [];
};

// ---------------------------------------------------------------- body cases

export interface BodyCase {
  /** Raw request body (JSON text, possibly malformed). */
  text: string;
  /** What was done to the base body, for failure output. */
  how: string;
}

type Path = (string | number)[];

function leafPaths(v: unknown, at: Path = [], out: Path[] = []): Path[] {
  out.push(at);
  if (Array.isArray(v)) v.forEach((x, i) => leafPaths(x, [...at, i], out));
  else if (v !== null && typeof v === 'object')
    for (const k of Object.keys(v)) leafPaths((v as Record<string, unknown>)[k], [...at, k], out);
  return out;
}

function getAt(v: unknown, p: Path): unknown {
  let cur = v;
  for (const k of p) cur = (cur as Record<string | number, unknown>)[k];
  return cur;
}

function setAt(root: unknown, p: Path, value: unknown): unknown {
  if (p.length === 0) return value;
  const parent = getAt(root, p.slice(0, -1)) as Record<string | number, unknown>;
  const k = p[p.length - 1]!;
  if (Array.isArray(parent)) parent[k as number] = value;
  else setOwn(parent, String(k), value);
  return root;
}

function deleteAt(root: unknown, p: Path): unknown {
  if (p.length === 0) return undefined;
  const parent = getAt(root, p.slice(0, -1)) as Record<string | number, unknown>;
  const k = p[p.length - 1]!;
  if (Array.isArray(parent)) parent.splice(k as number, 1);
  else delete parent[String(k)];
  return root;
}

const pathLabel = (p: Path) => (p.length ? p.join('.') : '<root>');

type Mutation = (base: unknown, at: Path) => { value?: unknown; text?: string; how: string };

const mutations: fc.Arbitrary<Mutation>[] = [
  // wrong type / hostile value at any position
  hostileJson.map((x): Mutation => (b, at) => ({
    value: setAt(b, at, x),
    how: `${pathLabel(at)} = ${toJsonText(x).slice(0, 80)}`,
  })),
  // extra key next to any object (prototype-pollution keys included)
  fc.tuple(hostileKey, hostileJson).map(([k, x]): Mutation => (b, at) => {
    const target = getAt(b, at);
    if (target === null || typeof target !== 'object' || Array.isArray(target))
      return { value: setAt(b, at, { [k]: x }), how: `${pathLabel(at)} = {${k}: …}` };
    setOwn(target as Record<string, unknown>, k, x);
    return { value: b, how: `extra key ${JSON.stringify(k)} at ${pathLabel(at)}` };
  }),
  // a key or element removed
  fc.constant<Mutation>((b, at) => ({ value: deleteAt(b, at), how: `delete ${pathLabel(at)}` })),
  // deep nesting in place of a value
  fc
    .tuple(
      fc.constantFrom(64, 1_000, 10_000, 50_000),
      fc.constantFrom('array', 'object') as fc.Arbitrary<'array' | 'object'>,
    )
    .map(([depth, kind]): Mutation => (b, at) => {
      const marker = '"__NEST__"';
      const text = toJsonText(setAt(b, at, '__NEST__')).replace(marker, nestedText(depth, kind));
      return { text, how: `${pathLabel(at)} nested ${depth} ${kind}s` };
    }),
  // edgy numbers where numbers are
  edgyNumber.map((n): Mutation => (b, at) => ({
    value: setAt(b, at, n),
    how: `${pathLabel(at)} = ${toJsonText(n)}`,
  })),
];

/** Whole-body garbage: not JSON, not an object, truncated, BOM, comments, trailing commas. */
const garbageBodies: fc.Arbitrary<BodyCase> = fc.oneof(
  fc
    .constantFrom(
      '',
      ' ',
      'null',
      'true',
      '0',
      '"string"',
      '[]',
      '[{}]',
      '{',
      '{"a":',
      '{"a":1,}',
      "{'a':1}",
      '{"a":1}//c',
      '/* c */{}',
      '\ufeff{}',
      '{"a":1}{"b":2}',
      '{"__proto__":{"polluted":true}}',
      '{"constructor":{"prototype":{"polluted":true}}}',
      nestedText(100_000, 'array'),
      nestedText(40_000, 'object'),
    )
    .map((text) => ({ text, how: `raw ${JSON.stringify(text.slice(0, 40))}` })),
  hostileJson.map((v) => ({ text: toJsonText(v), how: 'whole body hostile value' })),
);

/**
 * Body cases for one route: mutations of its valid bodies (any position, any of the mutations
 * above), edgy leaf replacements that often stay valid, whole-body garbage, and the contract's
 * invalid fixtures.
 */
export function bodyCases(
  bases: unknown[],
  invalidFixtures: unknown[] = [],
): fc.Arbitrary<BodyCase> {
  const mutated = fc
    .tuple(fc.constantFrom(...bases), fc.nat(), fc.oneof(...mutations))
    .map(([base, i, mutate]) => {
      const b = clone(base);
      const paths = leafPaths(b);
      const at = paths[i % paths.length]!;
      const r = mutate(b, at);
      return { text: r.text ?? toJsonText(r.value), how: r.how };
    });
  const edgy = fc
    .tuple(fc.constantFrom(...bases), fc.nat(), fc.oneof(hostileString, edgyNumber))
    .map(([base, i, leaf]) => {
      const b = clone(base);
      const leaves = leafPaths(b).filter((p) => {
        const x = getAt(b, p);
        return typeof x === typeof leaf || (leaf instanceof RawToken && typeof x === 'number');
      });
      if (!leaves.length) return { text: toJsonText(b), how: 'unchanged' };
      const at = leaves[i % leaves.length]!;
      return {
        text: toJsonText(setAt(b, at, leaf)),
        how: `edgy ${pathLabel(at)} = ${toJsonText(leaf).slice(0, 80)}`,
      };
    });
  const arbs: fc.Arbitrary<BodyCase>[] = [mutated, edgy, garbageBodies];
  if (invalidFixtures.length)
    arbs.push(
      fc
        .constantFrom(...invalidFixtures)
        .map((v) => ({ text: toJsonText(v), how: 'invalid fixture' })),
    );
  return fc.oneof(...arbs);
}

/** The contract's verdict on a raw body: does the route's schema accept what JSON.parse gives? */
export function bodyIsValid(r: RouteDef, text: string): boolean {
  let v: unknown;
  try {
    // RFC 8259 §8.1: a parser may ignore a leading byte order mark (Fastify's does).
    v = JSON.parse(text.replace(/^\ufeff/, ''));
  } catch {
    return false;
  }
  if (hasProtoKey(v)) return false; // the hub's JSON parser refuses these outright
  return r.body!.safeParse(v).success;
}

/** True if any object in `v` has an own `__proto__` key, or `constructor.prototype`. */
export function hasProtoKey(v: unknown): boolean {
  const stack: unknown[] = [v];
  while (stack.length) {
    const x = stack.pop();
    if (x === null || typeof x !== 'object') continue;
    if (Object.prototype.hasOwnProperty.call(x, '__proto__')) return true;
    const ctor = (x as Record<string, unknown>).constructor;
    if (
      Object.prototype.hasOwnProperty.call(x, 'constructor') &&
      ctor !== null &&
      typeof ctor === 'object' &&
      Object.prototype.hasOwnProperty.call(ctor, 'prototype')
    )
      return true;
    stack.push(...Object.values(x));
  }
  return false;
}

// ---------------------------------------------------------------- query strings and params

export type QueryInput = Record<string, string | string[]>;

/** False for strings with lone surrogates (they cannot be percent-encoded). */
export function wellFormed(s: string): boolean {
  try {
    encodeURIComponent(s);
    return true;
  } catch {
    return false;
  }
}

/** Query objects: the schema's own keys with hostile values, repeated keys, unknown keys. */
export function queryCases(r: RouteDef): fc.Arbitrary<QueryInput> {
  const own = Object.keys((r.query as unknown as { shape: Record<string, unknown> }).shape);
  const goodValues: Record<string, string[]> = {
    include: ['state'],
    type: ['light', 'sensor', 'device.registered', 'command.failed'],
    limit: ['1', '50', '200'],
    before: ['evt_01JF8Z3W5Q9V2K7M4N6P8R0001', 'cmd_01JF8Z3W5Q9V2K7M4N6P8R0001'],
    groupId: ['grp_01JF8Z3W5Q9V2K7M4N6P8R0001'],
    deviceId: ['dev_01JF8Z3W5Q9V2K7M4N6P8R0001'],
  };
  const value = (k: string) =>
    fc.oneof(
      fc.constantFrom(...(Object.hasOwn(goodValues, k) ? goodValues[k]! : ['x'])),
      hostileString.filter((s) => s.length < 500 && wellFormed(s)),
      fc.constantFrom('0', '-1', '201', '1e3', '1.5', 'NaN', 'Infinity', ' 5', '0x10', '', '[]'),
    );
  const key = fc.oneof(
    { weight: 4, arbitrary: own.length ? fc.constantFrom(...own) : fc.constant('x') },
    { weight: 1, arbitrary: hostileKey.filter((k) => k.length > 0 && wellFormed(k)) },
  );
  return fc
    .array(
      key.chain((k) =>
        fc.oneof(
          value(k).map((v) => [k, v] as const),
          fc.array(value(k), { minLength: 2, maxLength: 3 }).map((v) => [k, v] as const),
        ),
      ),
      { maxLength: 4 },
    )
    .map((entries) => {
      const q: QueryInput = {};
      for (const [k, v] of entries) setOwn(q as Record<string, unknown>, k, v);
      return q;
    });
}

/** `a=1&a=2&b=x`, percent-encoded (spaces as %20, so the oracle needs no '+' rule). */
export const queryString = (q: QueryInput): string =>
  Object.keys(q)
    .flatMap((k) =>
      ([] as string[])
        .concat(q[k]!)
        .map((v) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`),
    )
    .join('&');

/** find-my-way's default maxParamLength: longer path parameters are refused before routing. */
export const MAX_PARAM_LENGTH = 100;

/**
 * Path parameter values the router passes on to the route: well-formed ids of every kind, hostile
 * strings and encoded traversal, all correctly percent-encoded and within MAX_PARAM_LENGTH.
 */
export const paramValues: fc.Arbitrary<string> = fc
  .oneof(
    fc.constantFrom(...Object.values(ID_PREFIX).map((p) => `${p}_01JF8Z3W5Q9V2K7M4N6P8R0001`)),
    hostileString.filter((s) => s.length > 0 && wellFormed(s)).map(encodeURIComponent),
    fc.constantFrom(
      '..',
      '.',
      '%2e%2e',
      '..%2f..%2fetc%2fpasswd',
      '%252e%252e',
      '%00',
      'dev_01JF8Z3W5Q9V2K7M4N6P8R0001%00',
      'dev_01jf8z3w5q9v2k7m4n6p8r0001',
      'dev_01JF8Z3W5Q9V2K7M4N6P8R0001%20',
      'dev_01JF8Z3W5Q9V2K7M4N6P8R00012',
      '%E2%80%AE',
      '%F0%9F%92%A9',
    ),
  )
  .filter((s) => s.length <= MAX_PARAM_LENGTH);

/** Values the router itself refuses: malformed percent-encoding and over-long parameters. */
export const ROUTER_REFUSED_PARAMS = [
  '%',
  '%zz',
  '%E2%80',
  '%C0%AF',
  '%ED%A0%80',
  `dev_${'A'.repeat(MAX_PARAM_LENGTH)}`,
];

// ---------------------------------------------------------------- WebSocket frames

export type WsVerdict = 'ok' | 'ignored' | 'protocol-error' | 'too-large';

export interface WsFrame {
  data: string | Uint8Array;
  binary: boolean;
  how: string;
}

const validClient = fc.constantFrom<unknown>(
  { type: 'client:subscribe', data: { scope: 'all' } },
  {
    type: 'client:subscribe',
    id: 'x1',
    data: { scope: { deviceIds: ['dev_01JF8Z3W5Q9V2K7M4N6P8R0001'] } },
  },
  { type: 'client:ping', data: {} },
  { type: 'client:ping', id: 'p', data: { nonce: 'n' } },
);

/** Client frames: valid messages, mutated ones, unknown types, garbage text, binary. */
export const wsFrames: fc.Arbitrary<WsFrame> = fc.oneof(
  validClient.map((v) => ({ data: JSON.stringify(v), binary: false, how: 'valid' })),
  fc.tuple(validClient, fc.nat(), fc.oneof(...mutations)).map(([base, i, mutate]) => {
    const b = clone(base);
    const paths = leafPaths(b);
    const r = mutate(b, paths[i % paths.length]!);
    return { data: r.text ?? toJsonText(r.value), binary: false, how: r.how };
  }),
  fc.tuple(hostileString, hostileJson).map(([type, data]) => ({
    data: toJsonText({ type, data }),
    binary: false,
    how: `type ${JSON.stringify(type.slice(0, 30))}`,
  })),
  hostileJson.map((v) => ({ data: toJsonText(v), binary: false, how: 'hostile value' })),
  fc
    .constantFrom('', 'not json', '{', '[]', 'null', '"client:ping"', nestedText(20_000, 'array'))
    .map((data) => ({ data, binary: false, how: `raw ${JSON.stringify(data.slice(0, 20))}` })),
  fc.uint8Array({ maxLength: 64 }).map((data) => ({ data, binary: true, how: 'binary' })),
);

/**
 * What the protocol (API_GUIDE "Close codes") says must happen to a frame: over the size limit →
 * 1009; binary, invalid JSON,
 * not an object, or invalid data for a known type → 4002; an object whose `type` is an unknown
 * string → ignored; a valid ClientMessage → processed.
 */
export function wsVerdict(f: WsFrame, maxPayloadBytes: number): WsVerdict {
  const size = typeof f.data === 'string' ? Buffer.byteLength(f.data) : f.data.byteLength;
  if (size > maxPayloadBytes) return 'too-large';
  if (f.binary) return 'protocol-error';
  let v: unknown;
  try {
    v = JSON.parse(f.data as string);
  } catch {
    return 'protocol-error';
  }
  if (ClientMessage.safeParse(v).success) return 'ok';
  const type = v !== null && typeof v === 'object' ? (v as { type?: unknown }).type : undefined;
  if (typeof type === 'string' && type !== 'client:subscribe' && type !== 'client:ping')
    return 'ignored';
  return 'protocol-error';
}

// ---------------------------------------------------------------- response checks

/** Problems with an error response (empty when it is a proper contract ErrorResponse). */
export function envelopeProblems(status: number, body: unknown, expectedCode?: string): string[] {
  const out: string[] = [];
  const parsed = ErrorResponse.safeParse(body);
  if (!parsed.success) {
    out.push(`${status} body is not an ErrorResponse: ${JSON.stringify(body)?.slice(0, 200)}`);
    return out;
  }
  if (expectedCode && parsed.data.error.code !== expectedCode)
    out.push(`expected ${expectedCode}, got ${parsed.data.error.code}`);
  return out;
}

/**
 * Checks one answer to a fuzzed body against the contract: a body the schema rejects must get
 * 400 VALIDATION_FAILED with the envelope; one it accepts may get any status the contract lists
 * for the route (4xx with the envelope, 2xx matching the response schema). Never 5xx.
 */
export function bodyAnswerProblems(
  r: RouteDef,
  valid: boolean,
  status: number,
  raw: string,
): string[] {
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : undefined;
  } catch {
    return [`${status} with a non-JSON body: ${raw.slice(0, 200)}`];
  }
  if (status >= 500) return [`${status} ${raw.slice(0, 300)}`];
  if (!valid) {
    if (status !== 400) return [`invalid body got ${status}: ${raw.slice(0, 200)}`];
    return envelopeProblems(status, body, 'VALIDATION_FAILED');
  }
  if (!allowedStatuses(r).has(status)) return [`status ${status} is not in the contract`];
  if (status >= 400) return envelopeProblems(status, body);
  const schema = r.responses[status];
  if (schema === null) return raw ? [`${status} should have no body`] : [];
  const parsed = schema?.safeParse(body);
  return parsed && !parsed.success ? [`${status} body violates the contract`] : [];
}
