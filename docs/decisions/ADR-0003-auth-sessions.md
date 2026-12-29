# ADR-0003 — Authentication and sessions
**Status:** Accepted (H1, 2026-12-23)

## Decision
- Passwords: argon2id. The first user is created by the CLI (`pnpm nexus user:create`). There is no unauthenticated setup endpoint.
- A new `sessions` table (not in SRS §7): `id, user_id, token_hash (sha256), client_type, created_at, last_seen_at, expires_at, revoked_at`.
- Tokens are 32 random bytes, base64url. Only the hash is stored. 30-day sliding expiry.
- Web: `nexus_session` cookie, `HttpOnly; SameSite=Strict; Path=/`. The token is never exposed to JavaScript. State-changing requests must carry an `Origin` that matches the server.
- Android: `POST /auth/login {clientType:"android"}` returns the token in the body. It is sent as `Authorization: Bearer` and stored encrypted.
- WS upgrade accepts either the cookie or the Bearer header.
- Login rate limit: 10/min per IP. Logout revokes the session.
- MVP has a single `admin` role. The `users.role` column is reserved.

## Consequences
Meets FR-AUTH-01…04, NFR-SEC-01/02/05. Multi-user roles are an additive change later.
