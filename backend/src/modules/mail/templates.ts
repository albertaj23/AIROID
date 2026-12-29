/** The account emails (ADR-0014, ADR-0019): plain text plus simple HTML, no images, no tracking. */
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

/** Paragraphs, with at most one link between the two groups. */
function compose(
  to: string,
  subject: string,
  before: string[],
  link: string | undefined,
  after: string[],
): Mail {
  const text = [...before, ...(link ? [link] : []), ...after].join('\n\n');
  const p = (s: string) => `<p>${escapeHtml(s)}</p>`;
  const anchor = link ? [`<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`] : [];
  const html = [...before.map(p), ...anchor, ...after.map(p)].join('\n');
  return { to, subject, text: `${text}\n`, html };
}

const expiry = (expiresAt: string) =>
  `The link works once and expires on ${new Date(expiresAt).toUTCString()}.`;
const IGNORE = 'If you did not expect this email, you can ignore it.';

export function accountMail(input: AccountMailInput): Mail {
  const invite = input.kind === 'invite';
  return compose(
    input.to,
    invite ? `${input.by} invited you to AIROID` : 'Reset your AIROID password',
    [
      `Hello ${input.name},`,
      'AIROID is a hub for the smart devices on your network.',
      invite
        ? `${input.by} created an account for you. Open this link to join:`
        : `${input.by} sent you a link to choose a new password:`,
    ],
    input.link,
    [expiry(input.expiresAt), `Hub address: ${input.hubUrl}`, IGNORE],
  );
}

interface LinkMail {
  to: string;
  name: string;
  link: string;
  expiresAt: string;
}

export function verifyMail({ to, name, link, expiresAt }: LinkMail): Mail {
  return compose(
    to,
    'Confirm your email for AIROID',
    [`Hello ${name},`, 'Open this link to confirm that this address is yours:'],
    link,
    [expiry(expiresAt), IGNORE],
  );
}

export function forgotMail({ to, name, link, expiresAt }: LinkMail): Mail {
  return compose(
    to,
    'Reset your AIROID password',
    [`Hello ${name},`, 'Open this link to choose a new password:'],
    link,
    [expiry(expiresAt), 'If you did not ask for it, you can ignore this email.'],
  );
}

/** Sent instead of a verification link when another account already has the address. */
export function alreadyRegisteredMail(input: { to: string; name: string; hubUrl: string }): Mail {
  return compose(
    input.to,
    'You already have an AIROID account',
    [
      `Hello ${input.name},`,
      'Someone, perhaps you, entered this email address for an AIROID account.',
      `It already belongs to your account "${input.name}", so nothing was changed. To get back in, sign in or use "Forgot password?" here:`,
    ],
    input.hubUrl,
    [IGNORE],
  );
}

/** To the address that was replaced. The new one is left out. */
export function emailChangedMail(input: { to: string; name: string; hubUrl: string }): Mail {
  return compose(
    input.to,
    'The email of your AIROID account was changed',
    [
      `Hello ${input.name},`,
      'The email address of your AIROID account was just changed, so this one is no longer used.',
      'If that was not you, ask the hub\u2019s owner for help:',
    ],
    input.hubUrl,
    [],
  );
}

export function passwordChangedMail(input: { to: string; name: string; hubUrl: string }): Mail {
  return compose(
    input.to,
    'Your AIROID password was changed',
    [
      `Hello ${input.name},`,
      'The password of your AIROID account was just changed.',
      'If that was not you, use "Forgot password?" here, or ask the hub\u2019s owner:',
    ],
    input.hubUrl,
    [],
  );
}
