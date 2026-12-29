# Troubleshooting

Start with the quick checks, then go to the section that matches what you see. Examples use port 3000 and the LAN address `192.168.1.20`; use your own.

## Quick checks

1. Is the hub running? On the Mac:

   ```bash
   curl -s http://127.0.0.1:3000/api/v1/health
   ```

   Expect `{"status":"ok",…}`.

2. Is it listening on the LAN? Phones need LAN mode:

   ```bash
   lsof -nP -iTCP:3000 -sTCP:LISTEN
   ```

   `127.0.0.1:3000` means local only. Restart with `NEXUS_LAN=1`. `*:3000` means LAN mode.

3. What is the Mac's address? The hub prints its LAN URLs at startup. Or:

   ```bash
   ipconfig getifaddr en0
   ```

4. Can the phone reach it? In the phone's browser, open `http://192.168.1.20:3000/api/v1/health`. If that fails, the problem is the network or the firewall, not the app.

## The phone can't reach the hub

### macOS firewall

Check the state:

```bash
/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate
/usr/libexec/ApplicationFirewall/socketfilterfw --getblockall
```

`scripts/doctor.sh` prints the first line too. If the firewall is on, allow incoming connections for the `node` binary that runs the hub. The firewall needs the real path of the binary, not the Homebrew symlink:

```bash
NODE_BIN="$(readlink -f "$(command -v node)")"
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "$NODE_BIN"
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --unblockapp "$NODE_BIN"
/usr/libexec/ApplicationFirewall/socketfilterfw --getappblocked "$NODE_BIN"
```

Or in System Settings → Network → Firewall → Options, add `node` and set it to "Allow incoming connections". macOS may also ask "Do you want the application node to accept incoming network connections?" the first time the hub starts in LAN mode. Click **Allow**.

- If "Block all incoming connections" is on (`--getblockall` says enabled), per-app rules don't help. Turn it off.
- Homebrew puts each Node version at a new path (`/opt/homebrew/Cellar/node/<version>/bin/node`). Allow it again after upgrading Node.

### Hotspot or Wi-Fi client isolation

Some networks stop their clients from talking to each other: guest networks, public Wi-Fi, many office networks, and routers with "AP isolation" or "client isolation" turned on. The phone gets internet but can't open `http://192.168.1.20:3000`. The hub can't detect or fix this. Choose one of these:

- Turn off client isolation in the router settings, if it is your router.
- Use a different setup (next section).
- Use USB instead of the network ([USB fallback](#usb-fallback-adb-reverse)).

### Hotspot setups: phone as hotspot or Mac as hotspot

There are two ways to put the phone and the Mac on one network without a router.

**A. The phone is the hotspot and the Mac joins it** ("Mac on the phone's hotspot"):

1. Turn on the phone's hotspot. Join it from the Mac's Wi-Fi.
2. Start the hub with `NEXUS_LAN=1`. The Mac's Wi-Fi interface (`en0`) gets an address from the phone, and the hub prints it.
3. In the app, use that address.

The phone is the access point here, so client isolation between hotspot clients does not apply to phone-to-Mac traffic. Mobile data can stay off: Nexus needs no internet. With mobile data off, Android may report that the phone has no usable network. The app treats that as a hint only: it checks the connection with a ping and keeps reconnecting (backoff capped at 30 s) while it is in the foreground. "Find hubs" prefers the address on the phone's own hotspot subnet.

**B. The Mac is the hotspot (Internet Sharing) and the phone joins it:**

1. System Settings → General → Sharing → Internet Sharing. Share a connection (for example Ethernet) to devices using Wi-Fi. The Mac needs a second connection to share.
2. Join the Mac's network from the phone.
3. The Mac's address on that network is on a `bridge*` interface (usually `bridge100`, 192.168.2.1 by default). In LAN mode the hub lists it last in the startup printout, `/server/info`, the QR codes and the web `/connect` page. If you don't see it, restart the hub after turning Internet Sharing on, or find it and enter it by hand:

   ```bash
   ipconfig getifaddr bridge100
   ```

   Addresses in 192.168.64.0/24 on `bridge*` belong to Apple's virtual-machine network and are never listed.

Which setups work on the owner's devices will be recorded by the Wave 5 network validation (NET-002).

### USB fallback (`adb reverse`)

If no network setup works, connect the phone by USB. `adb reverse` makes port 3000 on the phone lead to port 3000 on the Mac. The hub can stay local only (no `NEXUS_LAN`), which is also the safest option.

```bash
source scripts/env.sh
adb devices
adb reverse tcp:3000 tcp:3000
```

Then, in the app, set the hub to host `127.0.0.1`, port `3000`. The app keeps sign-ins per hub address, so `127.0.0.1:3000` needs its own sign-in, separate from the Wi-Fi address.

- The rule lasts while the phone stays connected. Run the command again after unplugging the phone or restarting `adb`.
- `adb reverse --list` shows the active rules. `adb reverse --remove tcp:3000` removes this one.
- If the hub uses another port, use it on both sides: `adb reverse tcp:3000 tcp:3001` maps the phone's 3000 to the Mac's 3001.

### The Mac's IP address changed

DHCP can give the Mac a new address after it rejoins a network, after it sleeps, or when you switch between Wi-Fi and a hotspot.

- In LAN mode the hub checks its interfaces every 10 s. It logs `hub URLs changed` and sends `server:status` with the new URLs to connected clients. A phone that was using the old address can no longer reach the hub to get that message.
- Read the new address on the Mac: `ipconfig getifaddr en0`, the hub log, or the dashboard at `http://127.0.0.1:3000` (in LAN mode the hub still answers on loopback).
- On the phone: **Change hub**, then enter the new address, scan the code on the dashboard's **Connect a phone** page (it refreshes when the hub announces new addresses), or use **Find hubs on this network**. The terminal QR code is printed only at startup.
- To stop it happening, reserve a fixed IP for the Mac in the router's DHCP settings.

### mDNS ("Find hubs") finds nothing

- The hub advertises `_nexus._tcp` only in LAN mode. Check from the Mac with `dns-sd -B _nexus._tcp` (Ctrl-C to stop).
- Many hotspots and guest networks block multicast. Enter the address by hand.
- The app searches for 5 s. If it finds the hub but "none of its addresses answered", the phone sees the advertisement but can't reach the Mac: check the firewall and client isolation above.
- On newer Android versions discovery may also need the local-network permission ([below](#android-local-network-permission)).

### Android local-network permission

Newer Android versions may ask apps for permission to reach devices on the local network. The app targets SDK 37, whose SDK defines `android.permission.ACCESS_LOCAL_NETWORK` (Nearby devices group). If the phone enforces it, the app could fail to reach the hub on its LAN address, and "Find hubs" could find nothing, even though the phone's browser reaches the same address.

**This is unverified.** The app does not request the permission yet, and it has not been tested on a real phone. The on-device tests in Wave 5 (NET-001) will check it. Until then, if you see this:

- check the app's permissions in Android Settings → Apps → Nexus → Permissions, and allow "Nearby devices" if it is listed;
- use the [USB fallback](#usb-fallback-adb-reverse): `127.0.0.1` over `adb reverse` is not a local-network address;
- note the Android version and report it.

## Docker on macOS

Do not run the hub in Docker on a Mac. Docker Desktop runs containers in a Linux VM with its own network:

- the hub binds inside the VM, not on the Mac's Wi-Fi interface, so phones can't reach it without extra port forwarding;
- the hub's URL list and QR codes show the VM's addresses, which phones can't use;
- mDNS multicast does not cross the VM boundary, so phones can't discover the hub.

Docker is for CI and, in the future, for Linux and Raspberry Pi hosts only. On macOS, run `pnpm start` directly.

## Errors from the API or the WebSocket

### 403 `FORBIDDEN` "Cross-origin request refused"

The hub refuses a cookie-authenticated `POST`, `PATCH`, `PUT` or `DELETE`, or a WebSocket upgrade, when the `Origin` header is missing or doesn't match the `Host` header. A Bearer-authenticated request may leave out `Origin`, but if it sends one, it must match too.

Common causes:

- **`curl` with a cookie.** Add `-H 'Origin: http://127.0.0.1:3000'`, or use a Bearer token instead ([API_GUIDE.md](API_GUIDE.md#authentication)).
- **A proxy that rewrites `Host`.** The Vite dev proxy keeps it. Other proxies must keep it too, or the browser's `Origin` won't match.
- **A page on another host or port** calling the hub. Only the dashboard served by the hub (or the Vite dev server) is meant to use cookies.

### 403 `FORBIDDEN` "Host not allowed"

The request used a host name the hub doesn't accept. To block DNS rebinding, the hub only answers to an IP address (`http://192.168.1.20:3000`), `localhost`, a `.local` name or the Mac's own name. Open the hub by its IP address or `.local` name. A custom DNS name or a reverse proxy in front of the hub is not supported.

### The hub refuses to start: "NEXUS_HOST=… would expose the hub on the network"

`NEXUS_HOST` accepts only `127.0.0.1`, `::1` or `localhost`. To let phones connect, remove `NEXUS_HOST` and set `NEXUS_LAN=1` instead, so `/server/info`, the startup printout and mDNS all agree that the hub is on the network.

### WebSocket closed with 4001

The session ended:

- a sign-out of that session closes its sockets at once;
- a password reset on the Mac signs out every session; because the CLI is a separate process, open sockets close within one heartbeat (15 s by default);
- the session expired (30 days without use); also detected on the next heartbeat.

Sign in again. Clients should not keep reconnecting after 4001; the dashboard shows `Signed out`.

Other close codes are listed in [API_GUIDE.md](API_GUIDE.md#close-codes).

### Stuck on "Reconnecting…"

The client lost its WebSocket and keeps retrying with backoff (0.5 s up to 30 s, with jitter). Work through these:

1. Is the hub running? `curl -s http://127.0.0.1:3000/api/v1/health` on the Mac.
2. Does the client still have the right address? See [The Mac's IP address changed](#the-macs-ip-address-changed).
3. Is the network blocking it? Firewall, client isolation, a VPN on the phone.
4. Is the session still valid? With a Bearer token, `GET /api/v1/ws` without an upgrade returns `426` when the hub is reachable and the token is good, and `401` when the token is not:

   ```bash
   curl -s -i http://192.168.1.20:3000/api/v1/ws -H "Authorization: Bearer $TOKEN" | head -1
   ```

5. Read the hub log for `websocket connected` and `websocket closed by server` (with the close code). A repeating `4008` means the client reads too slowly; the hub closes a socket whose send buffer is over 1 MiB.
6. Android stops retrying while the app is in the background and reconnects when it returns to the foreground.

While the WebSocket is down, the dashboard still shows the devices it loaded over REST, so stale data with `Reconnecting…` means the REST side works and only the WebSocket is blocked (often a proxy or VPN that doesn't pass upgrades).

### 429 `RATE_LIMITED` on sign-in

More than 10 login attempts in one minute from one IP. Wait for the time given in the message.

### `EADDRINUSE` at startup

```text
Error: listen EADDRINUSE: address already in use 127.0.0.1:3000
```

Another process uses the port, often another hub. Find it, then stop it or use another port:

```bash
lsof -nP -iTCP:3000 -sTCP:LISTEN
NEXUS_PORT=3001 pnpm start
```

## Reset a password

On the Mac, from the repository (with the same `NEXUS_DATA_DIR`, if you set one):

```bash
pnpm nexus user:reset-password --username admin
```

It asks for the new password twice. Without a terminal, use `--password-stdin` or `NEXUS_ADMIN_PASSWORD`, as for `user:create` ([SETUP_MAC.md](SETUP_MAC.md#option-a-the-cli-recommended)). It prints:

```text
Password updated for "admin"; 2 session(s) signed out
```

- **It signs out every session of that user,** on every browser and phone. Open WebSockets close with 4001 within one heartbeat (15 s by default). Everyone signs in again with the new password.
- You can run it while the hub is running.
- Forgot the username? List them:

  ```bash
  sqlite3 data/nexus.db "select username from users"
  ```

## SQLite "database is locked" or `SQLITE_BUSY`

The hub opens SQLite in WAL mode with a 5 s busy timeout. Readers never block, and a writer waits up to 5 s for another writer. A lock error means another process held a write lock longer than that. Usual causes:

- **Two hubs on one data directory**, for example on two ports. Run one hub per data directory.
- **A `sqlite3` shell or a database browser** with an open write transaction on `nexus.db`. Close it.
- **The data directory on a synced or network folder** (iCloud Drive, Dropbox, a network share). SQLite's WAL needs a local disk. Move `NEXUS_DATA_DIR` to a local folder.

Find the other process:

```bash
lsof data/nexus.db
```

Never delete `nexus.db-wal` or `nexus.db-shm` while the hub runs; they hold committed data that is not yet in `nexus.db`. If the error comes back after the other process is gone, stop the hub, take a backup ([SETUP_MAC.md](SETUP_MAC.md#backups)), and start it again.

A request that hits a storage error gets `500 INTERNAL`, and the hub logs `unhandled error` with the cause.

## Still stuck

- Start the hub with `NEXUS_LOG_LEVEL=debug` and read the log ([SETUP_MAC.md](SETUP_MAC.md#8-logs)).
- Run `scripts/doctor.sh` for the toolchain, port and firewall state.
