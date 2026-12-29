/**
 * Generates the committed contract artefacts (ADR-0002):
 *   contracts/generated/openapi.json
 *   contracts/generated/json-schema/<SchemaId>.json
 *   docs/API_SPECIFICATION.md
 * Usage: tsx scripts/generate.ts [--out <root>]   (default root = repository root)
 * Output is deterministic so `contract-lock.sh --check` can diff it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  API_PREFIX,
  CONTRACT_VERSION,
  ERROR_HTTP_STATUS,
  PROTOCOL_VERSION,
  ROUTES,
  SESSION_COOKIE,
  WS_PATH,
  errorStatusesFor,
  registry,
  schemasById,
  type RouteDef,
} from '../src/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const outArg = process.argv.indexOf('--out');
const outRoot = outArg > 0 ? path.resolve(process.argv[outArg + 1] ?? '') : repoRoot;

type Json = Record<string, unknown>;
const idOf = (s: z.ZodType) => registry.get(s)?.id;
const strip = (j: Json) => {
  const { $schema: _s, $id: _i, ...rest } = j;
  return rest;
};
const ref = (s: z.ZodType, io: 'input' | 'output'): Json => {
  const id = idOf(s);
  if (id) return { $ref: `#/components/schemas/${id}` };
  return strip(z.toJSONSchema(s, { io, target: 'draft-2020-12', unrepresentable: 'any' }) as Json);
};

// ---- components ----
const all = z.toJSONSchema(registry, {
  target: 'draft-2020-12',
  uri: (id) => `#/components/schemas/${id}`,
  unrepresentable: 'any',
}) as { schemas: Record<string, Json> };
const components: Record<string, Json> = {};
for (const id of [...schemasById().keys()].sort()) components[id] = strip(all.schemas[id] ?? {});

// ---- paths ----
const oaPath = (p: string) => p.replace(/:([A-Za-z]+)/g, '{$1}');
function parameters(r: RouteDef): Json[] {
  const out: Json[] = [];
  const add = (obj: z.ZodObject | undefined, where: 'path' | 'query') => {
    if (!obj) return;
    const js = z.toJSONSchema(obj, {
      io: 'input',
      target: 'draft-2020-12',
      unrepresentable: 'any',
    }) as Json & {
      properties?: Record<string, Json>;
      required?: string[];
    };
    for (const [name, schema] of Object.entries(js.properties ?? {})) {
      out.push({
        name,
        in: where,
        required: where === 'path' || (js.required ?? []).includes(name),
        schema,
      });
    }
  };
  add(r.params, 'path');
  add(r.query, 'query');
  return out;
}
const paths: Record<string, Json> = {};
for (const r of ROUTES) {
  const responses: Json = {};
  for (const [status, schema] of Object.entries(r.responses)) {
    responses[status] = schema
      ? {
          description: 'Success',
          content: { 'application/json': { schema: ref(schema, 'output') } },
        }
      : { description: 'Success, no body' };
  }
  for (const status of errorStatusesFor(r)) {
    const codes = Object.entries(ERROR_HTTP_STATUS)
      .filter(([, s]) => s === status)
      .map(([c]) => c);
    responses[String(status)] = {
      description: `Error: ${codes.join(', ')}`,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
    };
  }
  const op: Json = {
    operationId: r.operationId,
    summary: r.summary,
    tags: [r.tag],
    'x-requirements': r.requirements,
    ...(r.auth ? { security: [{ cookieAuth: [] }, { bearerAuth: [] }] } : { security: [] }),
    ...(parameters(r).length ? { parameters: parameters(r) } : {}),
    ...(r.body
      ? {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: ref(r.body, 'input') } },
          },
        }
      : {}),
    responses,
  };
  const p = oaPath(r.path);
  paths[p] = { ...(paths[p] ?? {}), [r.method.toLowerCase()]: op };
}

const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Nexus API',
    version: CONTRACT_VERSION,
    description: `Local-first device hub. Realtime: WebSocket at ${WS_PATH} (protocol ${PROTOCOL_VERSION}); message schemas are ServerMessage and ClientMessage.`,
  },
  servers: [{ url: API_PREFIX }],
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: SESSION_COOKIE },
      bearerAuth: { type: 'http', scheme: 'bearer' },
    },
    schemas: components,
  },
  paths,
};

// ---- standalone JSON Schemas (one file per id, $refs between files) ----
const files = z.toJSONSchema(registry, {
  target: 'draft-2020-12',
  uri: (id) => `./${id}.json`,
  unrepresentable: 'any',
}) as { schemas: Record<string, Json> };

// ---- markdown spec ----
function md(): string {
  const lines: string[] = [];
  lines.push('# Nexus API Specification', '');
  lines.push(
    '> **Generated** by `contracts/scripts/generate.ts` from the zod schemas in `contracts/src`. Do not edit by hand.',
  );
  lines.push(
    `> Contract version **${CONTRACT_VERSION}** · base path \`${API_PREFIX}\` · realtime protocol **${PROTOCOL_VERSION}** at \`${WS_PATH}\`.`,
    '',
  );
  lines.push(
    'Authentication: web uses the HttpOnly `' +
      SESSION_COOKIE +
      '` cookie; Android sends `Authorization: Bearer <token>` (ADR-0003). Errors are `{ "error": ErrorBody }` (see codes below).',
    '',
  );
  lines.push(
    '## Changes in 2.2.0',
    '',
    'Networks, all additive. Device groups, devices, user groups and history each belong to one network, and administration is per network.',
    '',
    '- New routes: `/networks`, `/networks/:id`, `/networks/:id/members`, `/networks/:id/members/:userId`, `/hub/networks`, `/hub/networks/:id/admins`.',
    '- `Device`, `Group` and `UserGroup` gain `networkId`; `GET /auth/me` `access` gains `networks`. `access.admin` now means “administers at least one network”; `user.role` means hub owner.',
    '- Create requests for devices, device groups, user groups, discovery approval and UDP provisioning take an optional `networkId`. Left out, it is the only network the caller administers, or **400** when there are several.',
    '- `POST /users` takes an optional `networkId`: the network the invited person joins. `GET /events` takes a `networkId` filter.',
    '- The hub owner no longer sees devices in networks they do not belong to.',
    '',
  );
  lines.push(
    '## Changes in 2.1.0',
    '',
    'Linking a Google account needs the current password (threat model R-1, ADR-0014 addendum).',
    '',
    '- `POST /auth/google/link` takes `currentPassword`. An account that has a password must send it: missing is **400** (`field: currentPassword`), wrong is **403**. On the web it is checked before the redirect starts. A Google-only account (no password) sends none.',
    '- `GET /auth/me` `google` adds `email` (the linked Google address) and `hasPassword`.',
    '- When an admin changes an account’s email, its Google link is removed (R-2): the old address can no longer sign in.',
    '',
  );
  lines.push(
    '## Changes in 2.0.0',
    '',
    'A major version (ADR-0014): the invite-code routes are gone.',
    '',
    '- Removed: `POST /auth/register`, `GET /invites`, `POST /invites`, `DELETE /invites/:id` (`register`, `listInvites`, `createInvite`, `revokeInvite`), with their schemas and the `inv_` id prefix. They now answer 404.',
    '- Accounts are made by an admin with `POST /users`: by email invitation (no `password`), or `active` at once with a `password`.',
    '- The realtime protocol stays at 1 and every other route is unchanged.',
    '',
  );
  lines.push(
    '## Access control (ADR-0015, networks in 2.2.0)',
    '',
    'A network’s admins see and manage everything in it. A member sees and controls only the device groups granted to at least one of their user groups in that network, and the devices in them; ungrouped devices are for admins. A pending member, and an account in no network, see nothing.',
    '',
    '- A network, device, device group or user group outside the caller’s access answers **404**, exactly like an unknown id. Ids in request bodies must belong to the target network; a foreign id is answered like an unknown one (**400**). Lists (`/devices`, `/groups`, `/events`) cover all of the caller’s networks and are filtered. Events that belong to no network are for the hub owner.',
    '- Network management routes answer **403**, before the request is validated, to accounts that administer no network; an admin of one network gets **403** on an object they can see in another but do not administer. Account and hub routes answer **403** to everyone but the hub owner.',
    '- In a network made from 2.2.0 on, the “Everyone” user group gives new members every device group until an admin narrows it. Other user groups are granted nothing automatically.',
    '- `GET /auth/me` returns `access: { admin, deviceGroupIds, networks }`.',
    '- Realtime connections only receive messages about what they may see. When that changes, `access.changed` (same `access` body) is sent: resnapshot, and drop what is no longer listed.',
    '',
  );
  lines.push('## Endpoints', '');
  lines.push('| Method | Path | Auth | Request | Responses | Summary | Requirements |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of ROUTES) {
    const reqParts = [
      r.params ? `params: ${Object.keys(r.params.shape).join(', ')}` : '',
      r.query ? `query: ${Object.keys(r.query.shape).join(', ')}` : '',
      r.body ? `body: ${idOf(r.body) ?? 'inline'}` : '',
    ].filter(Boolean);
    const res = Object.entries(r.responses)
      .map(([s, sc]) => `${s} ${sc ? idOf(sc) : '(empty)'}`)
      .join('<br>');
    lines.push(
      `| ${r.method} | \`${r.path}\` | ${r.auth ? 'yes' : 'no'} | ${reqParts.join('<br>') || '—'} | ${res} | ${r.summary} | ${r.requirements.join(', ')} |`,
    );
  }
  lines.push('', '## Error codes', '', '| Code | HTTP |', '|---|---|');
  for (const [c, s] of Object.entries(ERROR_HTTP_STATUS)) lines.push(`| \`${c}\` | ${s} |`);
  lines.push(
    '',
    '## Realtime messages',
    '',
    'Envelope: `{ type, id, ts, seq, bootId, data }` (server → client). Client messages: `{ type, id?, data }`.',
    '',
  );
  lines.push('| Schema | Type |', '|---|---|');
  for (const [id, s] of schemasById()) {
    if (
      !/Message$|^ServerHello$|^Client(Subscribe|Ping)$/.test(id) ||
      id === 'ServerMessage' ||
      id === 'ClientMessage'
    )
      continue;
    const t = (s as z.ZodObject).shape?.type as z.ZodLiteral | undefined;
    lines.push(`| ${id} | \`${String(t?.value ?? '')}\` |`);
  }
  lines.push(
    '',
    '## Schemas',
    '',
    'Full definitions: `contracts/generated/openapi.json` (components) and `contracts/generated/json-schema/`.',
    '',
  );
  lines.push(
    [...schemasById().keys()]
      .sort()
      .map((k) => `\`${k}\``)
      .join(' · '),
    '',
  );
  return lines.join('\n');
}

// ---- write ----
const genDir = path.join(outRoot, 'contracts', 'generated');
fs.rmSync(genDir, { recursive: true, force: true });
fs.mkdirSync(path.join(genDir, 'json-schema'), { recursive: true });
fs.writeFileSync(path.join(genDir, 'openapi.json'), JSON.stringify(openapi, null, 2) + '\n');
for (const id of Object.keys(files.schemas).sort()) {
  fs.writeFileSync(
    path.join(genDir, 'json-schema', `${id}.json`),
    JSON.stringify(files.schemas[id], null, 2) + '\n',
  );
}
fs.mkdirSync(path.join(outRoot, 'docs'), { recursive: true });
fs.writeFileSync(path.join(outRoot, 'docs', 'API_SPECIFICATION.md'), md());
console.log(
  `generated ${Object.keys(files.schemas).length} schemas, ${ROUTES.length} routes -> ${path.relative(process.cwd(), genDir) || genDir}`,
);
