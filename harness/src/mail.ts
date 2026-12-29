/** Reads account links out of the hub's `file` mail transport (ADR-0014): `<dataDir>/outbox/`. */
import fs from 'node:fs';
import path from 'node:path';

export type LinkKind = 'join' | 'reset';

/** Undoes the quoted-printable soft breaks and `=3D` nodemailer may apply to a link line. */
const decode = (mail: string) => mail.replace(/=\r?\n/g, '').replace(/=3D/g, '=');

/**
 * Waits for a join or reset link mailed to `to` that is not in `seen`, adds it to `seen` and
 * returns its path and token.
 */
export async function mailedLink(
  dataDir: string,
  to: string,
  kind: LinkKind,
  seen: Set<string> = new Set(),
  timeoutMs = 10_000,
): Promise<{ path: string; token: string }> {
  const outbox = path.join(dataDir, 'outbox');
  const link = new RegExp(`/${kind}/([A-Za-z0-9_-]{43})`);
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    for (const file of fs.existsSync(outbox) ? fs.readdirSync(outbox) : []) {
      const mail = decode(fs.readFileSync(path.join(outbox, file), 'utf8'));
      if (!mail.includes(`To: ${to}`)) continue;
      const token = link.exec(mail)?.[1];
      if (!token || seen.has(token)) continue;
      seen.add(token);
      return { path: `/${kind}/${token}`, token };
    }
    if (performance.now() > deadline)
      throw new Error(`no ${kind} mail for ${to} within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
