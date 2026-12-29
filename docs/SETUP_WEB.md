# Use and develop the web dashboard

The dashboard is a React app in `web/`. In normal use the hub serves it, so there is nothing extra to install or run. This guide covers using it, signing in, and the development workflow.

Set up the hub first: [SETUP_MAC.md](SETUP_MAC.md).

## 1. Open the dashboard

Build once (part of `pnpm build`), then start the hub:

```bash
pnpm build
pnpm start
```

Open <http://127.0.0.1:3000>.

- The hub serves `web/dist/` at `/`. Any other `GET` path outside `/api/` returns `index.html`, so links such as `/devices/dev_…` and a browser refresh work.
- If `web/dist/index.html` is missing, the hub serves the API only and `/` returns a JSON 404. Run `pnpm build` (or `pnpm --filter @nexus/web build`).
- `NEXUS_WEB_DIST` points the hub at another build directory.

From another computer on the same network, start the hub with `NEXUS_LAN=1` and open one of the LAN URLs it prints, for example `http://192.168.1.20:3000`.

### Pages

| Path | Page |
|---|---|
| `/login` | Sign in |
| `/` | Dashboard: every device, its state and controls |
| `/devices/new` | Add a device (simulated profiles come from the hub) |
| `/devices/:id` | Device detail and command history |
| `/devices/:id/edit` | Rename, change type, metadata, groups |
| `/groups` | Groups |
| `/events` | Event log |
| `/connect` | Connect a phone: QR codes of the hub's LAN addresses |

The connection indicator in the header shows the realtime link: `Connecting…`, `Live`, `Reconnecting…`, `Offline` (the browser has no network) or `Signed out`.

The dashboard loads the device list over REST as soon as the page opens, without waiting for the WebSocket. If the WebSocket is blocked, you still see the data, and the indicator reads `Reconnecting…`. Every (re)connect then subscribes and takes a fresh snapshot.

Each control action sends a fresh idempotency key. On a network error, a client timeout (15 s) or a 502/503, the dashboard retries the same command with the same key up to 2 times, so a retry never runs a command twice. A `409 CONFLICT` or a `422` is shown and not retried.

### Connect a phone

**Connect a phone** in the navigation (`/connect`) helps pair the Android app:

- With the hub in LAN mode (`NEXUS_LAN=1`), it shows one QR code per LAN address from `GET /api/v1/server/info`, with the address under it. Loopback addresses are left out. Each code holds the same link as the terminal printout ([SETUP_MAC.md](SETUP_MAC.md#5-lan-mode-for-phones)), for example `nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000`. **The link carries the hub address only, never a token or password.**
- Scan a code with the phone's camera; it opens the Nexus app with the address filled in ([SETUP_ANDROID.md](SETUP_ANDROID.md#scan-the-qr-code)). If scanning fails, type the address shown under the code into the app.
- Local-only hub: the page says "LAN mode is off" and asks you to restart with `NEXUS_LAN=1`.
- LAN mode without a Wi-Fi or Ethernet address: "No network address found". Join a network, then reload.
- The page refreshes when the hub announces new addresses (`server:status`), for example after an IP change.
- The QR codes are drawn in the browser, with no network calls.

## 2. Signing in and cookies

- On a new hub the dashboard shows **Create your admin account** (from another device, enter the setup code printed in the hub terminal). Later accounts come from email invitations ([SETUP_MAC.md](SETUP_MAC.md#3-create-the-first-admin)).
- The dashboard signs in with `clientType: "web"`. The hub answers with a `nexus_session` cookie: `HttpOnly`, `SameSite=Strict`, `Path=/`, valid 30 days. Page scripts can't read it, and the login response body never contains the token.
- The session slides: while you use the dashboard, the expiry moves 30 days ahead (at most once a minute), and the cookie is renewed with it.
- Sign out from the dashboard to end the session on the hub. A password reset on the Mac signs out every session ([TROUBLESHOOTING.md](TROUBLESHOOTING.md#reset-a-password)).
- Login is limited to 10 attempts per minute per IP. The 11th gets `429 RATE_LIMITED`.

Cookies belong to one host name. `http://127.0.0.1:3000`, `http://localhost:3000` and `http://192.168.1.20:3000` each need their own sign-in.

### The Origin rule

For cookie sessions, the hub refuses every `POST`, `PATCH`, `PUT` and `DELETE`, and every WebSocket upgrade, unless the `Origin` header matches the `Host` header (`403 FORBIDDEN`). This blocks cross-site requests. Browsers send a matching `Origin` on their own, so the dashboard needs nothing special. It matters if you:

- put the dashboard behind a proxy that rewrites `Host` (the Vite dev proxy below keeps it);
- call the API with `curl` and a cookie: add `-H 'Origin: http://127.0.0.1:3000'`. Scripts should use a Bearer token instead ([API_GUIDE.md](API_GUIDE.md#authentication)).

## 3. Development workflow

Run the hub and the Vite dev server side by side. Vite serves the dashboard with hot reload and forwards `/api` (REST and the WebSocket) to the hub.

Terminal 1, the hub:

```bash
pnpm dev                      # from source, restarts on change; same data/ as pnpm start
# or: pnpm start              # the built hub; uses ./data
```

Terminal 2, the dashboard:

```bash
pnpm --filter @nexus/web dev
```

Open <http://localhost:5173>.

- The proxy target is `http://127.0.0.1:3000`. Change it with `NEXUS_DEV_BACKEND`:

  ```bash
  NEXUS_DEV_BACKEND=http://127.0.0.1:3001 pnpm --filter @nexus/web dev
  ```

- The proxy keeps the browser's `Host` header (`changeOrigin: false`). `Origin` and `Host` are both `localhost:5173`, so cookie writes and the WebSocket upgrade pass the Origin rule.
- The cookie is set for `localhost`, the dev server's host. Sign in again at `localhost:5173` even if you are already signed in at `127.0.0.1:3000`.
- `pnpm dev` and `pnpm start` share the same data directory, so an admin created with `pnpm nexus user:create` works in both ([SETUP_MAC.md](SETUP_MAC.md#7-data-directory)).

### Tests and checks

```bash
pnpm --filter @nexus/web test          # Vitest + Testing Library, with coverage
pnpm --filter @nexus/web typecheck
pnpm --filter @nexus/web build         # production build into web/dist
scripts/verify.sh --scope web --level fast
```

Unit tests mock the API with MSW and the contract fixtures; they don't need a running hub. They run with the harness network guard, so any non-loopback connection fails the test.

### End-to-end tests (gate G8)

Playwright drives the installed Google Chrome (no browser download) against the production build. The harness starts its own hub on a free port with a temporary data directory.

```bash
pnpm build
pnpm --filter @nexus/harness e2e            # 16 specs: sign-in, devices, groups, events, connect, realtime, …
pnpm --filter @nexus/harness offline-scan   # every page loads with all non-loopback requests blocked
```

Both run in `scripts/verify.sh --level full` as G8 ([README.md](../README.md#gates)).

### Rules for dashboard code

- Import only from `@nexus/contracts` (dependency-cruiser rule). Do not re-implement server rules: render state, send commands, show server errors.
- No CDN assets and no calls to non-loopback hosts. Everything is bundled.
- Merge realtime updates with the version rule in [API_GUIDE.md](API_GUIDE.md#client-merge-rule).
