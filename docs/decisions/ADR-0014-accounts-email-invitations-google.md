# ADR-0014 — Admin-created accounts, email invitations, Google sign-in

**Status:** Accepted (owner decisions 2026-12-26: SMTP mailbox; Google sign-in on Android and on the hub computer). **Supersedes the invite codes of ADR-0008.** Context: `docs/plans/WAVE6_PROPOSAL.md` §2–§3.

> **Superseded in part by [ADR-0016](ADR-0016-networks-open-signup-access-codes.md) (Wave 7).** (1) In "Accounts", an admin creating the account is no longer the only way to get one: people may also sign up with a username and password. (2) "Every non-admin account needs an email" now applies to invited accounts, not signed-up ones. (3) "Admin" in "Admin actions" and "Logging" means the hub owner; an invitation may name the network the person joins. Invitations, mail, Google sign-in (including "No sign-up via Google") and Addendum 1 still apply.

> **Superseded in part by [ADR-0019](ADR-0019-identity.md) (Wave 8).** "No sign-up via Google" no longer applies: a new Google account may choose a username and create an account. Never linking silently by email still applies.

## Accounts

- **States.** An account is `invited`, `active` or `disabled`. First-run setup still creates the first admin, as in ADR-0008.
- **Creating an account.** An admin creates it with `{ name, email, role }`. The hub creates it as `invited` and sends a **join email**. The token is 32 random bytes, base64url-encoded. Only `SHA-256(token)` is stored. It is single-use and expires after 48 h. Resending makes a new token and invalidates the old one.
- **Joining.** `GET /join/:token` (web route) → `getJoinInfo` returns `{ name, email, expiresAt }` or 410 if the token is used or expired. `completeJoin` takes `{ token, password }` or `{ token, google: { idToken } }`; for Google, the token's email must equal the invited email and be verified. On success the account becomes `active`, and a session is issued for the client type.
- **Admin actions.** Resend or revoke an invitation (revoking deletes an `invited` account); disable or enable an account (disabling ends all its sessions, closing realtime with code 4001); remove an account. **Password reset** emails a single-use reset link (48 h) in place of a temporary password.
- **Removed.** Invite codes: `register`, `createInvite`, `listInvites` and `revokeInvite` go away. Migration 0007 drops the `invites` table (codes used and unused; no other table refers to it). This is **contract 2.0.0**, a major version (ADR-0004 versioning); web and Android move to it in the same wave.
- **Emails.**
  - Usernames stay for password sign-in.
  - Email is unique, compared after lower-casing.
  - Every non-admin account needs an email.
  - An existing account without an email keeps working, and admins are prompted to add one.

## Mail (SMTP)

- **Package.** `nodemailer` (owner-approved).
- **Config.** `NEXUS_SMTP_URL` (for example `smtps://user:app-password@smtp.gmail.com:465`) or `NEXUS_SMTP_HOST`, `NEXUS_SMTP_PORT`, `NEXUS_SMTP_USER`, `NEXUS_SMTP_PASS` and `NEXUS_SMTP_SECURE`, plus `NEXUS_MAIL_FROM`.
- **Link base.** The join and reset links use `NEXUS_PUBLIC_URL`, defaulting to the first LAN URL from `server/info`.
- **Transport.** `NEXUS_MAIL_TRANSPORT=smtp|file|none`:
  - `smtp` sends real mail;
  - `file` writes `.eml` files to `<dataDir>/outbox/` for development and tests (never served over HTTP);
  - `none` sends nothing; the admin sees the link once in the UI, flagged "share this link yourself".

  Without a mail configuration, the hub falls back to `none` and shows a banner.
- **Secrets.** Never logged and never returned by any route; the security sweep checks this. Mail is sent outside the request transaction, with a retry, and sending failures are visible to the admin.
- **Content.** Emails are plain text plus simple HTML: what AIROID is, who invited you, the link, its expiry and the hub address. No tracking pixels.

## Google sign-in (OpenID Connect)

- **Package.** `jose` verifies ID tokens: signature against Google's JWKS (cached as the response headers allow), `iss` ∈ {`https://accounts.google.com`, `accounts.google.com`}, `aud` = `NEXUS_GOOGLE_CLIENT_ID`, `exp`/`iat` with 60 s of clock skew, and `email_verified = true`.
- **No sign-up via Google.** A Google identity (`sub`) signs into an account only if it is already **linked**, or if its verified email matches an `invited` account during join, or an `active` account that the user links from Account settings while signed in. Otherwise the answer is 403, saying "Ask an admin to invite this email". Disabled accounts are refused.
- **Web.** A server-side authorization-code flow with PKCE (S256) and `state`, both in a signed, httpOnly, SameSite=Lax cookie that lasts 10 minutes. It uses `GET /auth/google/start` and `GET /auth/google/callback`. The redirect URI is `http://localhost:<port>/api/v1/auth/google/callback`; Google forbids LAN IPs, so the web button appears only when the page origin is `localhost` / `127.0.0.1` and Google is configured. The client secret is `NEXUS_GOOGLE_CLIENT_SECRET` (env, never logged). No Google script loads in our pages, so the CSP is unchanged; the redirect to Google is a top-level navigation.
- **Android.** Credential Manager, with `androidx.credentials` and `googleid` (owner-approved), using `setServerClientId(<web client id>)`. It gets an ID token and posts it to `POST /auth/google/token` with `{ idToken, clientType: "android" }`. This works against a LAN hub.
- **Internet.** The hub needs internet only to fetch the JWKS. Password sign-in is unaffected when offline.
- **Tests.** A local OIDC issuer (test JWKS) through `NEXUS_OIDC_TEST_ISSUER`, honoured **only** when `NEXUS_ENV=test`, which the security tests assert. No real Google calls in CI.

## Security notes

- **Rate limits.** The rate limits of ADR-0006 cover `completeJoin`, the Google routes and reset completion.
- **Token checks.** Tokens are compared in constant time.
- **Error messages.** Error messages don't reveal whether an email exists, except to admins.
- **Logging.** Every account change is logged as an event, for admins only.
- **Joining for another user.** A member can never complete a join for someone else, because joins are bound to the token, plus the email for Google.

## Addendum 1 (2026-12-27, contract 2.1.0): linking needs the password; email changes unlink

Owner decision on threat-model risks R-1 and R-2 (`docs/security/WAVE6_THREAT_MODEL.md`).

- **R-1, re-authentication.** `POST /auth/google/link` takes `currentPassword`. An account that has a password must send it: missing is 400 (`field: currentPassword`), wrong is 403, and the route keeps its per-IP rate limit. On the web the password is checked before the redirect to Google starts, so a stolen session alone cannot start the flow. An account without a password (joined with Google) sends none; it always has an email, and only a Google account with that email can be linked.
- **R-2, email changes.** When an admin changes an account's email, its Google identity is removed (event `google.unlinked`, with the admin as actor), together with the outstanding links. The person signs in with their password, or, if they joined with Google only, the admin sends a password-reset link to the new address and they link Google again.
- **Clients.** `GET /auth/me` `google` adds `email` (the linked address) and `hasPassword`. Web and Android ask for the password before linking and show the linked address.
