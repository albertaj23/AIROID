/**
 * TST-003: secret scanner for a scripted session (NFR-SEC-02, ADR-0003). Given the session's
 * secrets (password, tokens, and what the hub derives from them), reports every place one shows up
 * in text that a client or the logs can see.
 */
import { createHash } from 'node:crypto';

export interface Secret {
  /** What it is, for the report ("android token", "password hash", …). */
  label: string;
  value: string;
}

/** sha256 hex of a token: what sessions.token_hash stores (ADR-0003). */
export const tokenHash = (token: string) =>
  createHash('sha256').update(token, 'utf8').digest('hex');

/** A token plus every encoding of it worth looking for. */
export function tokenSecrets(label: string, token: string): Secret[] {
  return [
    { label, value: token },
    { label: `${label} sha256`, value: tokenHash(token) },
    {
      label: `${label} sha256 (base64url)`,
      value: createHash('sha256').update(token).digest('base64url'),
    },
    { label: `${label} (url-encoded)`, value: encodeURIComponent(token) },
  ];
}

/** Patterns that are secret whatever their value. */
export const SECRET_PATTERNS: { label: string; re: RegExp }[] = [
  { label: 'argon2 hash', re: /\$argon2(id|i|d)\$/ },
  { label: 'password_hash column', re: /password_?hash/i },
  { label: 'token_hash column', re: /token_?hash/i },
];

export interface Leak {
  where: string;
  what: string;
}

/** Every secret or secret pattern found in `text`, labelled with `where`. */
export function findSecrets(where: string, text: string, secrets: Secret[]): Leak[] {
  const out: Leak[] = [];
  for (const s of secrets)
    if (s.value && text.includes(s.value)) out.push({ where, what: s.label });
  for (const p of SECRET_PATTERNS) if (p.re.test(text)) out.push({ where, what: p.label });
  return out;
}

/** One HTTP exchange as a client saw it. */
export interface Exchange {
  label: string;
  status: number;
  headers: Record<string, string | string[] | number | undefined>;
  body: string;
}

/**
 * Text of an exchange a client can read, minus the parts that are supposed to carry a credential:
 * `set-cookie` (the web session) and the `token` field of an android login body.
 */
export function visibleText(x: Exchange, opts: { allowTokenField?: boolean } = {}): string {
  const headers = Object.entries(x.headers)
    .filter(([k]) => k.toLowerCase() !== 'set-cookie')
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join('\n');
  let body = x.body;
  if (opts.allowTokenField) {
    try {
      const o = JSON.parse(body) as Record<string, unknown>;
      delete o.token;
      body = JSON.stringify(o);
    } catch {
      /* not JSON: scan as is */
    }
  }
  return `${headers}\n\n${body}`;
}
