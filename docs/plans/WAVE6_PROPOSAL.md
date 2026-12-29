# Wave 6 proposal: real devices over UDP, Google sign-in, admin-created accounts with email invitations

Status: **draft for the owner's decisions** (2026-12-26). Nothing here is built yet.

## Where we are

- **Devices.** Only the simulator adapter is real. `mqtt`, `http` and `bluetooth` exist only as names in the contract.
- **Hub reach.** The hub is local-first: HTTP and WebSocket on the LAN, optional `NEXUS_LAN=1`, and no internet exposure.
- **Accounts.** First-run setup creates the admin. An admin can create users directly (`createUser`) or hand out **invite codes** that people redeem on `register`. There are roles (admin, member), sessions per device, and password reset by an admin.

---

## 1. UDP protocol for real IoT devices over the internet

### What it takes

UDP gives no delivery guarantee, ordering, security or session. A protocol on top has to supply each of them:

| Need | Proposal |
|---|---|
| Framing | One message per datagram, at most 1200 bytes (no IP fragmentation). Header: version, type, device id, 64-bit counter. Body: CBOR or compact JSON. |
| Security | A per-device 256-bit key, issued at provisioning. A two-message handshake (client random, then server random) derives session keys with HKDF-SHA256. Every packet after that is ChaCha20-Poly1305 (AEAD), with a replay window over the counter. This follows the DTLS-PSK / Noise-PSK design, and it is built only from Node's own `crypto`, so it needs no new dependency. Reviewers get a short threat model. |
| DoS and amplification | A stateless cookie on first contact (as in DTLS HelloVerify). No reply bigger than the request until the handshake is verified. A rate limit per source IP and per device. Unknown devices are dropped silently. |
| Reliability | Commands carry an id; the device acks; the hub retransmits with backoff for up to the existing command timeout, so the command result keeps today's semantics (ADR-0005). State reports are fire-and-forget; the next report repairs any loss. |
| Liveness and NAT | The device sends a heartbeat every 20–25 s. This keeps the NAT mapping open and drives `online` / `offline`. |
| Fit with the hub | A new adapter `udp` behind the existing protocol module. Devices appear like any other: capabilities, state, commands, events, realtime. A device's first verified hello either registers it or creates a discovery candidate waiting for approval. |
| Provisioning | An admin creates a "UDP device". The hub shows the device id, the key and the hub address **once**, as a QR code and as a string, for flashing. Keys can be rotated and revoked. |
| Reference devices | A Node device client (also used by the tests), a Python client, and an ESP32 (Arduino / ESP-IDF) sample using mbedTLS. The ESP32 sample compiles in CI, but cannot be run here. |

### The hard part: reaching the hub from the internet

A device on the internet can only reach the hub if the hub is reachable. There are three ways:

1. **Port forwarding.** One UDP port (for example 5684) is forwarded on your router to the hub, plus a dynamic-DNS name. This is the simplest and has no cloud cost. It does not work behind carrier-grade NAT, which is usual on mobile hotspots and many ISPs. **The hub currently runs on a phone hotspot, so this would not work from there.**
2. **Relay.** A small relay server that you host (for example a tiny VPS). The hub and the devices both connect out to it, so it works behind any NAT. The end-to-end encryption above still applies, so the relay never sees the plaintext. It needs a server you own.
3. **Overlay VPN** (Tailscale or WireGuard) on the hub and the devices. It is easy for computers and phones, and harder for microcontrollers.

**Suggestion:** build the protocol so it does not care how the hub is reached. Ship direct UDP first, which needs (1) or a LAN, and keep (2) as a follow-on card. In every case only the UDP port faces the internet. The HTTP API and the web app stay on the LAN.

---

## 2. Google sign-in

### What it takes

OpenID Connect with Google. The hub verifies Google's ID token: signature against Google's published keys (JWKS), audience equal to our client ID, issuer, and expiry. It then signs in the **existing** account whose verified email matches. Nobody can create an account just by having a Google account. That keeps the admin-controlled model below.

### Constraints that shape it

- **Who must set it up.** You need a Google Cloud project with an OAuth client. Only you can create it, with your own Google account. The client ID goes in the hub's env file; it is not a secret. A client secret is only needed for the web redirect flow.
- **Web.** Google only allows sign-in redirects and origins on **https or `localhost`**, and never on a raw IP such as `http://192.168.x.x`. Google sign-in in the browser therefore works:
  - on the hub computer itself (`http://localhost:…`);
  - or once the hub has a real HTTPS domain (dynamic DNS plus a certificate, for example via Caddy).

  We would use the server-side redirect flow with PKCE. That loads no Google script into our pages, so the CSP and the "no third-party requests" rule (AC10) stay intact; the only exception is the sign-in navigation itself.
- **Android.** Credential Manager ("Sign in with Google") returns an ID token with **no redirect URI**, so it works against a LAN hub. It needs an Android OAuth client with the app's signing fingerprint, and two Google Play Services libraries.
- **Internet at sign-in.** Verifying a token needs the hub to reach Google (keys are cached for a while). Password sign-in keeps working offline.

---

## 3. Admin-created accounts with email invitations (replacing invite codes)

### Proposal

- **Creating an account.** The admin creates the account: name, email and role. The hub emails a **join link** containing a single-use, random token. Only a hash of the token is stored, and the link expires after 48 h. On the join page the user either sets a password or links Google; the Google email must match the invited email.
- **Invite codes are retired.** Existing unused codes are revoked by migration, and the `register`-with-code route is removed (contract 2.0.0, a major version bump, with web and Android updated in the same wave).
- **Account states.** An account is *invited*, *active* or *disabled*. Admins can:
  - resend or revoke an invitation;
  - disable or re-enable an account;
  - reset a password, which also emails a link instead of showing a temporary password.
- **Sending mail.** Delivery needs a sender: an SMTP mailbox (for example your Gmail with an app password), or a transactional mail service API key. Secrets live in the env file, are never logged, and the security sweep checks this. When no mail is configured, the admin sees the link once to copy and share; this is the same flow, just delivered by hand.
- **Reachability of the link.** The link points at the hub's URL, so it only works where the hub is reachable: your LAN, or an HTTPS domain.

### "Separate groups": one possible meaning

You might mean **user groups**: for example "Family" and "Guests", each allowed to see and control only some **device groups**. That is a sizeable access-control feature, touching every route, the realtime filtering and both clients. It is worth doing, but as its own card. See the questions.

---

## Dependencies this would add (each needs your OK)

| Package | Where | Why |
|---|---|---|
| `nodemailer` | backend | SMTP delivery, the de-facto standard, no native code |
| `jose` | backend | Verifying Google ID tokens against JWKS (small, standard) |
| `androidx.credentials` + `com.google.android.libraries.identity.googleid` | Android | Sign in with Google |
| none | UDP | Node `dgram` + `crypto`, ESP32 via mbedTLS |

## Proposed Wave 6 cards (after decisions)

1. **ADR-0013 to ADR-0015**, threat models, and contract 2.0.0 (coordinator).
2. **BE-UDP:** the UDP adapter, handshake and crypto, reliability, provisioning API, discovery hookup, fuzzing of the datagram parser, and a chaos test with packet loss.
3. **DEV-SDK:** the Node and Python reference device clients, and the ESP32 sample (compile-only).
4. **BE-AUTH:** email invitations, join, account states, mail transport, migration from invite codes, OIDC verification and the Google redirect flow.
5. **WEB-AUTH:** the join page, the admin invitations and users UI, the Google button (shown only when configured and reachable), and the UDP device provisioning UI with its QR code.
6. **AND-AUTH:** Credential Manager Google sign-in, the join deep link, and the provisioning view.
7. Optional follow-ups: the UDP relay, user groups with device-group access, and an HTTPS domain for the hub.
