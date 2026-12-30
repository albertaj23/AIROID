# ADR-0018 — Hosting on Railway and TLS

**Status:** Accepted (owner approved Wave 8 phase 1). **Supersedes in part:** ADR-0006 (plain HTTP as the only transport, and "reverse proxies are unsupported"). Plan: `docs/plans/WAVE8_PLAN.md` §1 and §4. Not yet built: cards BE-020, OPS-001 and QA-004.

## Context

The hub runs only on a Mac on the home network, over plain HTTP. The owner wants it online as a real service, at proof-of-concept cost.

## Decision

- **D1. Railway, one Docker service with a volume, keeping SQLite.** The free plan keeps data on a disk; $5 a month if it must never sleep. It is an ordinary container, so moving elsewhere needs settings, not code.
- **D2. The online hub is the main one.** The Mac hub stays for development and offline use. They do not sync. The online hub starts empty.
- **Hosted mode** (`NEXUS_HOSTED=1`, never set on the Mac):
  - `NEXUS_PUBLIC_URL` must be `https://`, or the hub does not start. The host's proxy ends TLS.
  - Only the public host is accepted (`healthcheck.railway.app` and `localhost` for `/api/v1/health` alone).
  - The Origin check compares with the public address. Cookies are `Secure` (the session with `__Host-`). HSTS is sent.
  - mDNS, Wi-Fi scanning, LAN addresses and the direct UDP listener are off.
- **First owner.** Setup always needs `NEXUS_SETUP_CODE`, typed by the owner into the host's dashboard and never printed.
- **Limits** that ignore the address, per account and per day, and at most 4 password hashes at once.
- **At home (optional).** HTTPS with the hub's own authority, pinned by fingerprint on Android; unencrypted Wi-Fi only redirects. Devices reach the online hub through a home bridge, since neither host documents incoming UDP.

The Mac hub behaves as ADR-0006 says, including its host allowlist.

## Client address behind the proxy

Online, address limits use `X-Real-IP`. They are only worth something if a visitor cannot set it.

> **X-Real-IP test result (OPS-001):** passed on Railway, 2026-12-30. Twelve wrong sign-ins from one computer, a new account name each time. With a fake `X-Real-IP` on each: ten `401`, then `429`. With a fake `X-Forwarded-For` on each: the same. With two fake `X-Real-IP` headers on each, sent while that computer was already limited: twelve `429`. Not tried yet: a second network at the same time (does every visitor get their own limit?) and IPv6.

## Consequences

- One instance and one disk: a restart is a short outage, and scaling out would need another database.
- Backups: the host's volume backups, a daily copy by the hub (newest three), and the copy before each migration. The restore is tried once before go-live.
- Secrets exist only in the host's dashboard and are typed there by the owner.
