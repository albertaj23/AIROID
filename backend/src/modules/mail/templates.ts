/** The two account emails (ADR-0014): plain text plus simple HTML, no images, no tracking. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface AccountMailInput {
  kind: 'invite' | 'reset';
  to: string;
  name: string;
  /** Username of the admin who sent it. */
  by: string;
  link: string;
  hubUrl: string;
  expiresAt: string;
}

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export function accountMail(input: AccountMailInput): Mail {
  const invite = input.kind === 'invite';
  const subject = invite ? `${input.by} invited you to AIROID` : 'Reset your AIROID password';
  const lines = [
    `Hello ${input.name},`,
    'AIROID is a hub for the smart devices on your network.',
    invite
      ? `${input.by} created an account for you. Open this link to join:`
      : `${input.by} sent you a link to choose a new password:`,
  ];
  const after = [
    `The link works once and expires on ${new Date(input.expiresAt).toUTCString()}.`,
    `Hub address: ${input.hubUrl}`,
    'If you did not expect this email, you can ignore it.',
  ];
  const text = [...lines, input.link, ...after].join('\n\n');
  const p = (s: string) => `<p>${escapeHtml(s)}</p>`;
  const link = escapeHtml(input.link);
  const html = [...lines.map(p), `<p><a href="${link}">${link}</a></p>`, ...after.map(p)].join(
    '\n',
  );
  return { to: input.to, subject, text: `${text}\n`, html };
}
