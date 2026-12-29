# ADR-0006 — Network binding and transport security for the MVP
**Status:** Accepted (H1, 2026-12-23)

> **Superseded in part by [ADR-0018](ADR-0018-hosting-and-tls.md) (Wave 8).** For the online hub, plain HTTP and "reverse proxies are unsupported" no longer apply: it is reached over HTTPS through the host's proxy. The Mac hub behaves as written here.

## Decision
- Default bind `127.0.0.1:3000`. `NEXUS_LAN=1` binds `0.0.0.0`, logs every LAN URL, and turns on mDNS `_nexus._tcp`.
- The MVP uses plain HTTP/WS on the LAN. The Android `network_security_config` permits cleartext, because hub IPs are arbitrary private addresses.
- **Accepted risk:** on a shared or untrusted network the session token and traffic can be sniffed. Mitigation for the MVP: local-only by default, session revocation, short guidance in the docs.
- First post-MVP item: TLS with a hub-generated self-signed certificate, pinned by fingerprint shown in the web UI (trust on first use) on Android.
- No outbound network calls in core paths (dependency-cruiser rule + runtime guard in tests). No CDN assets.

## Consequences
Meets NFR-SEC-07 and NFR-REL-01 with minimal setup friction. Upgrading to TLS needs no API change.

## Addendum TST-003 (Wave 4): hardening from the security sweep
- **Bind:** a blank `NEXUS_HOST` means 127.0.0.1; a non-loopback `NEXUS_HOST` is refused unless `NEXUS_LAN=1`, so the hub is never on the network while it reports `lan: false` (F8).
- **Host allowlist (DNS rebinding, F12):** requests are answered only when `Host` is an IP literal, `localhost`/`*.localhost`, a `*.local` mDNS name or the Mac's own name; others get 403 before routing. Custom DNS names and reverse proxies are unsupported in the MVP.
- **Origin:** the scheme must match too (F2); a Bearer request that sends an Origin must send a matching one, on REST as on the WS upgrade (F1).
- **Headers (F5):** strict CSP (`default-src 'self'`, no inline script, `frame-ancestors 'none'`), nosniff, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP same-origin; `Cache-Control: no-store` on API responses.
- **Errors:** the 429 and router-level refusals (bad percent-encoding) use the contract error envelope (F9, F3); `GET /api` is a JSON 404, not the SPA (F7). An oversized body stays 400 `VALIDATION_FAILED`, as documented (F4).
- **Logs:** query strings are never logged (F10).
- **Known, not fixed (info, F11):** about 1 in 4 000 refused WS upgrades reaches the client as a connection reset instead of the 401/403 body, because @fastify/websocket destroys the socket right after writing the refusal. The client treats it as a failed connect either way.
