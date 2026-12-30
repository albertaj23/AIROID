# Nexus handbook: build, run, use and test it yourself

One document for working with this project hands-on. Commands were run against the code on 2026-12-24; accounts and networks (section 3) were rewritten for Wave 7 on 2026-12-29. Deeper references are linked at the end of each section.

**What Nexus is:** a local hub that runs on your Mac. It keeps a list of devices (simulated for now), lets you control them from a web dashboard and an Android app, keeps every client in sync in real time over a WebSocket, and works without internet. Accounts: the first admin (the hub's owner) is created once; everyone else signs up or is invited. Devices live in networks, and you see only the networks you are in.

```
 Browser (dashboard)  ─┐                      ┌─ SQLite  (data/nexus.db)
                       ├─ HTTP + WebSocket ── Hub (Node, Fastify) ─┤
 Android app        ───┘   port 3000           └─ simulated devices
```

---

## 1. One-time setup

You need: Node 22+ (26 tested), pnpm 9+ (12 tested), git. For the Android app and the full test gates also JDK 17 and the Android SDK (the repo's `scripts/env.sh` finds them).

```bash
cd ~/Desktop/RA-AIROID
scripts/doctor.sh            # what running the hub needs; add --dev for the whole toolchain
pnpm install --frozen-lockfile
pnpm build                   # contracts → backend → web (the dashboard ends up in web/dist)
```

Run `pnpm build` again after pulling changes. The hub serves whatever is in `web/dist`; a rebuild is picked up on the next page reload, no restart needed for the web part. Server code changes need a hub restart.

---

## 2. Running the hub

### Only this Mac (default, safest)

```bash
pnpm start
```

Open http://127.0.0.1:3000. Stop with **Ctrl+C**.

### So your phone can connect (LAN mode)

```bash
NEXUS_LAN=1 pnpm start
```

The startup printout lists the Mac's network addresses with a QR code each (the QR holds only the address, never a password or code). The hub also announces itself on the network (`_nexus._tcp`), which the app's **Find hubs** uses.

### While developing (restarts on every server change)

```bash
pnpm dev                                   # hub from source, port 3000
pnpm --filter @nexus/web dev               # dashboard dev server on http://127.0.0.1:5173 (proxies /api to :3000)
```

### A practice hub that can't touch your real data

Use a throwaway data folder and another port. Delete the folder afterwards.

```bash
NEXUS_DATA_DIR=/tmp/nexus-practice NEXUS_PORT=3100 pnpm start
```

### Is something already running? Two hubs at once?

```bash
lsof -nP -iTCP:3000 -sTCP:LISTEN          # who listens on 3000 (PID in the 2nd column)
kill <PID>                                 # stop that one hub
```

Only one hub should use a port. An old hub left running in a closed terminal tab keeps answering with old code.

### Settings

Put them in front of the command, or in a `.env` file at the repo root (`cp .env.example .env`; your shell wins over the file). The ones you'll actually use:

| Variable | Default | What it does |
|---|---|---|
| `NEXUS_LAN` | off | `1` = reachable from phones on the same Wi-Fi/hotspot |
| `NEXUS_PORT` | `3000` | port (`0` = any free port) |
| `NEXUS_DATA_DIR` | `<repo>/data` | where `nexus.db` lives |
| `NEXUS_LOG_LEVEL` | `info` | `warn` for a quieter terminal, `debug` for more |
| `NEXUS_SIGNUP` | `open` | `off` = only invited accounts, no self sign-up |
| `NEXUS_MAX_ACCOUNTS` | `50` | sign-up is refused from this many accounts on |
| `NEXUS_SIM_SEED` | random | a number makes simulated sensors repeatable |
| `NEXUS_BOOTSTRAP_USER` / `NEXUS_BOOTSTRAP_PASSWORD` | unset | create the first admin at startup if none exists |

Full table: [SETUP_MAC.md §6](SETUP_MAC.md#6-configuration).

---

## 3. Accounts

Passwords: 10–256 characters. Usernames: letters, digits, `.`, `_`, `-`.

### The first admin (three ways, pick one)

**A. In the dashboard** (easiest). On a hub with no account, http://127.0.0.1:3000 shows **Create your admin account**. From this Mac no code is needed. From another device (phone, other computer) you also type the **setup code** printed in the hub's terminal under "First run"; it works once and changes on every start until the account exists.

**B. CLI** (on the Mac; asks for the password twice, hidden):

```bash
pnpm nexus user:create --username admin
```

**C. At startup:**

```bash
NEXUS_BOOTSTRAP_USER=admin NEXUS_BOOTSTRAP_PASSWORD='choose-a-long-one' pnpm start
```

### The CLI: every command

```bash
pnpm nexus --help
pnpm nexus user:create --username <name>              # always an admin
pnpm nexus user:reset-password --username <name>      # signs that user out everywhere, voids their links
pnpm nexus hub:code                                   # a one-use code (24 h) to create one network
pnpm nexus db:migrate                                 # create/upgrade the database (the hub also does this at startup)
```

Non-interactive password: `printf '%s' "$PW" | pnpm nexus user:create --username sam --password-stdin`, or `NEXUS_ADMIN_PASSWORD=… pnpm nexus …`. Use `NEXUS_DATA_DIR=…` in front to target the practice hub's database. The CLI can run while the hub is running.

There is no CLI command for invitations or for listing users: those go through the dashboard or the HTTP API (next section).

### Adding people

In the dashboard: **Admin › Users → Invite someone** (username, email, role). The hub emails a join link that works once and expires after 48 hours; the person opens it and sets a password (or uses Google, if configured). Without a mail setup the dashboard shows you the link to share yourself. Mail settings are in [ADR-0014](decisions/ADR-0014-accounts-email-invitations-google.md#mail-smtp).

**Invited accounts** join the network you choose in the invitation.

### Who can do what

| Who | What |
|---|---|
| Hub owner (the account's hub role is "Admin") | accounts (**Users**: invite, disable, delete, password links), hub codes, the list of networks. Sees **no devices** of a network they are not in |
| Network admin | everything inside that network: devices, groups, user groups, people, join code, settings |
| Member | the device groups their user groups grant there, and the devices in them |
| Waiting for approval, or in no network | nothing |

The two roles are separate: making someone a hub "Admin" shows them no devices, and making them a "Member" again leaves them admin of any network they run.

Whoever runs the computer can read the whole database, whatever these rules say. Traffic on your Wi-Fi is not encrypted, so someone listening on it can read passwords and codes ([threat model](security/WAVE7_THREAT_MODEL.md)).

### Who can see activity

Activity shows when people are home, so a network admin chooses who sees it: **Everyone** in the network (the default), **People I choose**, or **Only admins**. Admins always can, and everything is still recorded. Everyone can still see and use their devices.

Set it on the network's page in the dashboard, under **Who can see activity**. A change applies at once, also for someone who has the page open. The Android app follows the setting but cannot change it. The API can too: see [Who sees activity](API_GUIDE.md#who-sees-activity).

A line without a name was done at the device itself, before names were kept, or by an account that has since been deleted.

### Letting people sign themselves up

Sign-up is **on by default**: anyone who can reach the hub can make an account (username, password of 10 characters or more, no email). The new account sees nothing until it uses a code. Set `NEXUS_SIGNUP=off` to allow only invited accounts. Accounts that never use a code are removed after 7 days (on the online hub, after 48 hours if the address is not confirmed).

There is no "forgot password" for accounts without an email address. The hub owner can set a new password (**Users** → **Set password**, or **Reset password** in the Android app), add an email address and send a reset link, or run `pnpm nexus user:reset-password --username <name>`.

There are two kinds of code. Each is shown once, when it is made.

| Code | Who makes it | What it does | Lasts |
|---|---|---|---|
| Join code | a network's admin | lets people into that network | 7 days, 10 uses |
| Hub code | the hub owner (or `pnpm nexus hub:code`) | lets one account create one network | 24 hours, 1 use |

### In the web dashboard

- **Rooms:** the Overview has two views, **All** and **Rooms**. Rooms shows one device group per page with large controls: swipe, use the arrow keys or tap a name to change page, tap a tile to switch the device, drag its slider for brightness or volume, **More** for everything else. A group with no devices has no page.
- **Sign up:** on the sign-in page, **Create an account**. The **Welcome** page then offers **Join a network** and **Create a network**.
- **Join:** type the join code, **Check code**, look at the network's name and who runs it, then **Join this network** (or **Ask to join**, if the admin approves people). While you wait, the page says who has to approve you; you go in by yourself when they do. **Withdraw request** cancels.
- **Create a network:** name it, type the hub code, **Create network**. Give the join code shown to the people you want in. The hub owner needs no code.
- **Another network:** **Networks** → **Join or create another**. With two or more, a switcher chooses which one is shown.
- **Approve or turn down:** **Networks** → the network. Requests are listed with **Approve** and **Turn down**. Turn approval on or off with **Approve new people before they are in** under **Settings**.
- **Remove someone:** same page, **People** → **Remove** → slide. It takes effect at once and **cancels the join code**, so make a new one for the next person. **Leave this network** removes yourself; the last admin cannot leave.
- **Join code:** same page: **Make a new code** (cancels the old one) or **Revoke**.
- **Settings:** same page: rename, approval, delete (only when it has no devices; you type its name).
- **Hub codes (hub owner):** **Users** → **Hub codes** → **Make a hub code**. Unused codes can be revoked there.

### In the Android app

- **Sign up:** after choosing the hub, **Create an account** on the sign-in screen (shown only when sign-up is on).
- Then **Join a network** (**Check code**, then **Join this network**) or **Create a network** (name and hub code).
- **Menu → Network settings:** name, **Approve new members**, the join code (**Make a new code**, **Revoke code**), people waiting (**Approve**, **Turn down**), members (**Make admin**, **Remove from network**), **Leave network**, **Delete network**.
- **Menu → Join or create a network** adds another; the switcher chooses which one is shown.
- **Hub codes** (hub owner): in the **Menu** and under **Account**.

### Two things to watch

- **New networks share by default.** New members get every device group of the network, also in "Home" on a new hub, until you narrow "Everyone" under **User groups**. "Home" on a hub upgraded from an earlier version keeps the access it had: add new people to a user group there.
- **Disabling or deleting an account cancels the join codes** of the networks it was in, so make new ones for the next person. With sign-up open that person can still make a new account, but it sees nothing without a new code.

### Your own account

**Account** (click your name): change password (signs out your other browsers/phones), see where you're signed in, sign out one session or all others.

---

## 4. Doing everything from the terminal (curl recipes)

The API lives under `/api/v1`. Scripts sign in as an "android" client to get a token. Set these once per terminal:

```bash
HUB=http://127.0.0.1:3000
read -s -p "Password for admin: " PW; echo
TOKEN=$(curl -s -X POST $HUB/api/v1/auth/login -H 'Content-Type: application/json' \
  -d "{\"username\":\"admin\",\"password\":\"$PW\",\"clientType\":\"android\"}" | jq -r .token)
AUTH="Authorization: Bearer $TOKEN"
curl -s $HUB/api/v1/auth/me -H "$AUTH" | jq .
```

### Users

```bash
# invite by email: the account stays "invited" until the person opens the link
curl -s -X POST $HUB/api/v1/users -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"username":"sam","email":"sam@example.com","role":"member"}' | jq '{id, status, invitation}'

# or create an account that is active at once, with a password
curl -s -X POST $HUB/api/v1/users -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"username":"kim","password":"another-long-pass","role":"member"}' | jq '{id, status}'

curl -s $HUB/api/v1/users -H "$AUTH" | jq '.items[] | {id, username, role}'             # list users
curl -s -X PATCH $HUB/api/v1/users/<usr_id> -H "$AUTH" -H 'Content-Type: application/json' -d '{"role":"admin"}'
curl -s -X POST  $HUB/api/v1/users/<usr_id>/password -H "$AUTH" -H 'Content-Type: application/json' -d '{"newPassword":"a-new-long-pass"}'
curl -s -X DELETE $HUB/api/v1/users/<usr_id> -H "$AUTH"
```

### Devices and commands

```bash
curl -s $HUB/api/v1/simulator/profiles -H "$AUTH" | jq -r '.items[].profile'          # light plug thermostat sensor speaker

# add a simulated light
curl -s -X POST $HUB/api/v1/devices -H "$AUTH" -H 'Content-Type: application/json' -d '{
  "name":"Desk Lamp","type":"light","connection":"simulator","adapterConfig":{"profile":"light"},
  "capabilities":[{"name":"power","type":"boolean","writable":true},
                  {"name":"brightness","type":"integer","min":0,"max":100,"unit":"%","writable":true}]}' | jq -r .id

DEV=<dev_id from above>
curl -s -X POST $HUB/api/v1/devices/$DEV/commands -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"type":"toggle","capability":"power"}' | jq '{status, error}'
curl -s -X POST $HUB/api/v1/devices/$DEV/commands -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"type":"set","capability":"brightness","value":40}' | jq '{status, error}'
curl -s "$HUB/api/v1/devices/$DEV/state" -H "$AUTH" | jq .
curl -s "$HUB/api/v1/devices?include=state" -H "$AUTH" | jq '.items[] | {name, status}'

# take a simulated device offline / back online
curl -s -X POST $HUB/api/v1/simulator/devices/$DEV/connectivity -H "$AUTH" -H 'Content-Type: application/json' -d '{"online":false}' | jq .status

curl -s "$HUB/api/v1/events?limit=10" -H "$AUTH" | jq -r '.items[] | "\(.timestamp)  \(.type)"'
curl -s $HUB/api/v1/server/info -H "$AUTH" | jq .                                      # addresses, LAN mode
```

A value out of range (`"value":150`) is refused with `422` and a reason, and nothing is sent to the device.

Every endpoint, with request/response shapes: [API_GUIDE.md](API_GUIDE.md) and [API_SPECIFICATION.md](API_SPECIFICATION.md).

---

## 5. Android app

```bash
source scripts/env.sh
cd android && ./gradlew :app:assembleDebug            # → android/app/build/outputs/apk/debug/app-debug.apk
adb devices                                            # the phone must be listed as "device"
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Phone prerequisites: Developer options → **USB debugging** on; plug in, choose **File transfer** in the USB notification, unlock and **Allow** the debugging prompt (and **Allow** the accessory prompt on the Mac if it appears).

Connect: start the hub with `NEXUS_LAN=1`, then in the app either **Find hubs**, scan the terminal QR with the phone camera (opens the app), or type the address (e.g. `http://10.235.144.191:3000`). Sign in (new people open the join link from their invitation first). If the phone can't reach the Mac at all: `adb reverse tcp:3000 tcp:3000` and use `http://127.0.0.1:3000` in the app.

### The app for the online hub

Add the hub's address to `android/local.properties` (this file is never committed), or pass `-Pnexus.hubUrl=…` to Gradle:

```properties
nexus.hubUrl=https://<your hub's address>
```

The app then opens straight to sign-in on that hub; **Advanced → Use my own hub** still connects to a hub at home. Without the line, the app asks for a hub first. Someone who already chose a hub in the app keeps it.

Without `https://`, the app only connects to a hub at home: a private address such as `192.168.…`, or a name ending in `.local`.

### A signed release APK

Make your key once, outside the repository. `keytool` asks for a password:

```bash
source scripts/env.sh
"$JAVA17_HOME/bin/keytool" -genkeypair -v -keystore "$HOME/airoid-release.jks" -alias airoid -keyalg RSA -keysize 3072 -validity 10000
```

Keep the file and its password somewhere safe: without them, phones cannot update the app. Then create `android/keystore.properties` (also never committed):

```properties
storeFile=/Users/<you>/airoid-release.jks
storePassword=<the password>
keyAlias=airoid
keyPassword=<the password>
```

Build the APK, and print its SHA-256 fingerprint:

```bash
cd android && ./gradlew :app:assembleRelease     # → app/build/outputs/apk/release/app-release.apk
"$(sed -n 's/^sdk.dir=//p' local.properties)"/build-tools/*/apksigner verify --print-certs app/build/outputs/apk/release/app-release.apk
```

Without `keystore.properties` the file is `app-release-unsigned.apk`, which a phone will not install.

**Links that open the app.** Android opens the hub's email links in the app by itself only once the hub publishes the app's fingerprint. Set `NEXUS_ANDROID_CERT_SHA256` on the hub to the SHA-256 printed above, and the hub serves it at `/.well-known/assetlinks.json` (not tried on a phone yet). Without it, on the phone open **Settings → Apps → Nexus → Open by default → Add link** and tick your hub's address, or use **Use an invitation or reset link** on the sign-in screen.

More: [SETUP_ANDROID.md](SETUP_ANDROID.md), [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

---

## 6. Testing it yourself

### A 10-minute manual walkthrough

1. Practice hub: `NEXUS_DATA_DIR=/tmp/nexus-practice NEXUS_PORT=3100 pnpm start`, open http://127.0.0.1:3100.
2. Create the admin account.
3. **Add device** → Simulated Light → **Add device**. On its page: toggle **Power**, drag **Brightness** → each control shows **Applied**, **Command history** shows **Succeeded**.
4. Open the same page in a second browser window: change brightness in one, watch the other follow within a second.
5. **Take offline** → status goes Offline, commands are refused; **Bring online** again.
6. **Groups** → create "Desk", tick the lamp. Dashboard → **Group** view.
7. **Activity** → **Filter** by device; drag a slider → its changes are one line.
8. **Admin › Users** → **Invite someone** (a member). Open the join link in a private window and set a password. That user sees no Admin menu.
9. **Admin › Users** → reset that user's password → the private window is signed out at once.
10. Stop the hub with Ctrl+C, watch the dashboard say **Reconnecting…**, start it again → **Live** with "Resynced: the hub restarted".
11. Press **⌘K** to search pages and devices; try the theme toggle (moon/sun) and a narrow window (bottom tab bar).
12. Clean up: Ctrl+C, then `rm -rf /tmp/nexus-practice`.

### Automated tests

| Command | What it runs | Time |
|---|---|---|
| `pnpm test` | all unit/integration tests: contracts, backend, web, harness | ~1 min |
| `pnpm --filter @nexus/backend test` | only the server (`web`, `contracts`, `harness` likewise) | |
| `pnpm --filter @nexus/backend exec vitest run tests/integration/auth` | one folder; add `-t "invitation"` to filter by test name | |
| `pnpm --filter @nexus/harness smoke` | 24-step end-to-end check against a real production hub | ~2 s |
| `pnpm --filter @nexus/harness e2e` | browser tests in your installed Chrome (needs `pnpm build` first) | ~30 s |
| `pnpm --filter @nexus/harness offline-scan` | proves the dashboard makes no internet requests | ~10 s |
| `pnpm --filter @nexus/harness cross` | web and Android talking to the same hub (needs JDK 17) | ~10 s |
| `pnpm --filter @nexus/harness load` | 20 live clients + 50 requests/s for 30 s, checks the speed targets | ~40 s |
| `pnpm --filter @nexus/harness chaos` | dropped/stalled connections, hub killed mid-command | ~25 s |
| `cd android && ./gradlew :core:test :app:testDebugUnitTest` | Android unit tests (`source scripts/env.sh` first) | ~1 min |
| `node scripts/trace.mjs` | every requirement in docs/SRS.md has a test | instant |

The test suites never use port 3000 or your `data/` folder: each starts its own hub on a free port with a temporary database.

### The gates (everything at once)

```bash
pnpm verify:fast     # lint, types, unit tests, contract check   (~1 min; also runs on every commit)
pnpm verify          # + install check, build, integration, smoke (~2 min)
pnpm verify:full     # + browser, web↔Android, chaos/load, requirement trace (~3 min)
```

It prints one line per gate (G0–G11) and `verify: PASS` or which gate failed with the path of its log, e.g. `reports/verify-…/G4.log`. Results are appended to [STABILITY_LOG.md](STABILITY_LOG.md).

---

## 7. Where things are

| Path | What |
|---|---|
| `backend/src/modules/*` | hub features: auth & accounts, tenancy (networks and codes), access (who may see what), devices, groups, user groups, commands, state, events, discovery, network |
| `backend/src/websocket/` | live updates |
| `backend/src/cli/` | the `pnpm nexus` commands |
| `contracts/src/` | the API definition shared by every part (change it only through a contract change) |
| `web/src/pages/`, `web/src/components/` | dashboard screens and pieces; `web/src/styles.css` holds the theme |
| `android/core`, `android/app` | Android client library and app |
| `harness/` | smoke, browser, load, chaos and security tests |
| `data/` | your database (git-ignored; back it up by copying the folder while the hub is stopped) |
| `docs/` | everything else: [ARCHITECTURE](ARCHITECTURE.md), [API_GUIDE](API_GUIDE.md), [SETUP_MAC](SETUP_MAC.md), [SETUP_WEB](SETUP_WEB.md), [SETUP_ANDROID](SETUP_ANDROID.md), [TROUBLESHOOTING](TROUBLESHOOTING.md), decisions in `decisions/` |

---

## 8. When something goes wrong

| Symptom | Fix |
|---|---|
| Blank page, or old-looking dashboard | `pnpm build`, then reload. Still old? An old hub is still running: `lsof -nP -iTCP:3000 -sTCP:LISTEN`, `kill <PID>`, start again |
| `EADDRINUSE` at startup | another hub holds the port: find and stop it as above, or use `NEXUS_PORT=3100` |
| Forgot the admin password | `pnpm nexus user:reset-password --username admin` |
| Phone can't reach the hub | hub started with `NEXUS_LAN=1`? Same Wi-Fi? `scripts/net-check.sh` shows addresses, firewall and whether each address answers |
| `403 Host not allowed` | use the IP address or the `.local` name, not a custom DNS name |
| Join link refused | it was used, replaced or is older than 48 hours: **Resend** it from Admin › Users |
| New account sees nothing | it has not used a code yet, or is waiting for approval. In "Home", add it to a user group |
| "This code is not valid or has expired" | mistyped, older than its limit, used up, revoked or replaced: ask for a new one |
| `429` on sign-in | 10 attempts per minute per address; wait a minute |
| `429` on sign-up, "Send again" or changing an email | 15 a day per address; try the next day, or from another network |
| `429` on "Forgot password?" | 10 an hour and 20 a day per address. One account gets at most 3 reset mails an hour and 5 a day |
| The dashboard stays "reconnecting" with many tabs open | one account has at most 10 live connections (3 before it is in a network): close some tabs |
| Invitations stop arriving after about 10 a day | invitations and notices have a tenth of the daily mail cap; raise `NEXUS_MAIL_DAILY_MAX` if your mail service allows it |
| Commit refused by the hook | it ran `verify:fast`; the failing gate's log path is printed |
| Start over completely | stop the hub, `rm -rf data`, start again → first-run setup |

More: [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

---

## 9. Online

The hub can also run on the internet, as a container on Railway. The Mac hub does not change: it still runs on `127.0.0.1` with the settings above.

- The image is built from the `Dockerfile` in the repository root. CI builds it and runs a smoke test on every push to `main`.
- The step-by-step guide for a first deployment, the variables, Google and Brevo, backups, restore and updating is in **[DEPLOY.md](DEPLOY.md)**.
- Not yet run on the real service: see the status table at the top of DEPLOY.md.

### Hosted settings

`NEXUS_HOSTED=1` turns on the online rules (ADR-0018). Never set it on the Mac.

| Variable | Hosted |
|---|---|
| `NEXUS_PUBLIC_URL` | required: `https://`, a public name, no path, user name or query |
| `PORT` | where to listen, on `0.0.0.0`; else `NEXUS_PORT`, else `3000` |
| `NEXUS_SETUP_CODE` | exactly 10 letters and digits (spaces, hyphens and capitals ignored); needed to create the first owner, from anywhere; never printed |
| `NEXUS_SECRET_KEY` | 32 bytes, base64url or standard base64 |
| `NEXUS_LAN`, `NEXUS_UDP`, `NEXUS_UDP_PORT` | must be unset (a relay is allowed) |
| `NEXUS_MAIL_TRANSPORT` | `brevo`, `smtp` or `none` (a warning); `file` is refused |

With it the hub answers only to the public host (health also to `healthcheck.railway.app` and `localhost`), uses `Secure` cookies, sends HSTS, counts address limits by the proxy's `X-Real-IP`, asks for an email address at sign-up, and lets only confirmed or Google accounts (and the owner) create or join a network. It advertises nothing and names no address but the public one.

### The daily copy

The online hub copies its database next to it as `nexus.db.daily-YYYY-MM-DD` (mode `0600`): when it starts, if the newest copy is over a day old, and then once a day. The newest three are kept. A failure is logged (`daily database copy failed`) and the hub keeps running. The copy does not include the secret key: keep that in a password manager.

### Restoring a copy

1. Stop the hub. Nothing may write to the database while you work.
2. In the data folder, move `nexus.db`, `nexus.db-wal` and `nexus.db-shm` aside (do not delete them yet).
3. Copy the chosen `nexus.db.daily-…` to `nexus.db`. Keep the same secret key (`NEXUS_SECRET_KEY` or `secret.key`).
4. Start the hub and sign in. Changes made after the copy are gone, and people who signed in since must sign in again.

A test does steps 3 and 4 in a new data folder. It has not been done on the real service, where reaching the files on the volume needs Railway's own tools.

### Moving the Mac's database online

The online hub starts empty. To take the Mac's data instead:

1. Stop **both** hubs. A copy of a running database can miss recent changes (they sit in `nexus.db-wal`).
2. Take `nexus.db` **and** `secret.key` from the Mac's data folder, together. Without the key the device keys and access codes in the database cannot be read. If `nexus.db-wal` is still there, the hub did not stop cleanly: start and stop it once more.
3. Put both in the volume's folder (`/data`), remove any `nexus.db-wal` and `nexus.db-shm` there, and unset `NEXUS_SECRET_KEY` so that `secret.key` is used (or set the variable to the file's contents).
4. Start the online hub and sign in with the Mac's accounts. Devices and the Android app must be pointed at the new address.

How to get files onto a Railway volume has not been tried.
