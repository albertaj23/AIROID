# Set up the Android app

The Android app is native Java in `android/`, with two modules: `:core` (plain-Java client: REST, WebSocket, store, reconnect) and `:app` (the UI). It runs on Android 8.0 (API 26) and later. This guide covers building the debug APK, installing it, connecting it to the hub, and running the Android tests against a real hub.

Set up the hub first: [SETUP_MAC.md](SETUP_MAC.md).

## 1. Prerequisites

| Tool | Where | Notes |
|---|---|---|
| JDK 17 | `brew install openjdk@17` | Android builds use JDK 17, not the system JDK |
| Android SDK | `/opt/homebrew/share/android-commandlinetools` by default | platforms 36/37, build-tools, platform-tools. Set `ANDROID_HOME` if yours is elsewhere |
| `adb` | Android SDK platform-tools | to install the app and for the USB fallback |
| Gradle | the wrapper in `android/` | no separate install |

Exact versions: [TOOLCHAIN.md](TOOLCHAIN.md). `scripts/env.sh` finds JDK 17 (`JAVA17_HOME`) and the SDK, and puts `adb` on the `PATH`. `scripts/doctor.sh` checks all of them.

## 2. Build the debug APK

```bash
source scripts/env.sh
cd android
JAVA_HOME="$JAVA17_HOME" ./gradlew :app:assembleDebug
```

The APK is `android/app/build/outputs/apk/debug/app-debug.apk`. It is signed with the local debug key.

### Unit tests and lint

```bash
source scripts/env.sh
cd android
JAVA_HOME="$JAVA17_HOME" ./gradlew :core:test :app:testDebugUnitTest :app:lintDebug
```

Or through the gate runner, from the repository root:

```bash
scripts/verify.sh --scope android --level merge
```

### Integration tests against a real hub

`:core:integrationTest` runs the `:core` client (REST, WebSocket, store, idempotency, discovery, logout) against a running hub. It is not part of `test` or `check`, and it never counts as up to date.

Start a hub, then point the task at it:

```bash
pnpm build
NEXUS_BOOTSTRAP_USER=admin NEXUS_BOOTSTRAP_PASSWORD='change-me-please' pnpm start
```

In a second terminal:

```bash
source scripts/env.sh
cd android
JAVA_HOME="$JAVA17_HOME" ./gradlew :core:integrationTest \
  -PnexusUrl=http://127.0.0.1:3000 -PnexusUser=admin -PnexusPassword='change-me-please'
```

- Use a hub you don't mind changing: the tests create devices, send commands and sign out sessions.
- The password reaches the test JVM through the environment (`NEXUS_IT_PASSWORD`), not as a `-D` flag.
- Without `-PnexusUrl`, Gradle prints a warning and every test is skipped.
- `-PnexusCrossDevice=<deviceId>` also runs `CrossClientIT`, the Android half of the G9 cross-client gate. The harness passes it; you normally don't run it by hand ([README.md](../README.md#gates)).
- One test keeps a connection idle across 3 heartbeats, so a run takes about a minute.

## 3. Install on a phone

1. On the phone, turn on **Developer options** and **USB debugging**.
2. Connect it by USB and accept the "Allow USB debugging" prompt on the phone.
3. Check that `adb` sees it, then install:

```bash
source scripts/env.sh
adb devices
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

`-r` replaces an earlier install and keeps its data. Start the app from the launcher ("Nexus"), or:

```bash
adb shell am start -n com.nexus.android/.MainActivity
```

App logs:

```bash
adb logcat --pid="$(adb shell pidof com.nexus.android)"
```

### Emulator

The emulator reaches the Mac's loopback interface at `10.0.2.2`. The hub can stay local-only: enter host `10.0.2.2`, port `3000`. This is standard emulator behaviour; it has not been run against this project yet (no emulator image on the build Mac).

## 4. Point the app at the hub

The hub must be reachable from the phone. Over Wi-Fi or a hotspot, start it in LAN mode:

```bash
NEXUS_LAN=1 pnpm start
```

The printout lists the LAN URLs, for example `http://192.168.1.20:3000`, each with a QR code. The dashboard shows the same codes on its **Connect a phone** page (`/connect`, [SETUP_WEB.md](SETUP_WEB.md#connect-a-phone)).

There are three ways to set the hub on the **Connect to your hub** screen. It opens on first launch, and later from **Change hub** in the main menu or on the sign-in screen.

### Scan the QR code

1. Scan a QR code with the phone's camera app. Each code holds a link like:

   ```text
   nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000
   ```

2. The camera app offers to open it in Nexus. The app opens **Connect to your hub** with the address filled in: "Hub address filled in: … Test the connection or save."
3. Tap **Test connection**, then **Save and continue**, and sign in.

Nexus itself needs no camera permission. The link carries only the hub address:

- The app reads only the `url` parameter and ignores any other. A link with two `url` parameters is refused. A token is never taken from a link.
- The address must be exactly `http://host:port` or `https://host:port` (an optional trailing `/`). A link with credentials, a path, a query, a fragment or no port is refused with "This link cannot be used: …".
- A link to the hub that is already configured changes nothing.

To try the link without a camera, send it over adb:

```bash
adb shell am start -a android.intent.action.VIEW -d 'nexus://connect?url=http%3A%2F%2F192.168.1.20%3A3000'
```

### Find hubs on this network

1. Tap **Find hubs on this network**. The app searches for `_nexus._tcp` (mDNS) for 5 seconds: "Searching for hubs on this network…".
2. Pick a hub from **Hubs on this network**. The app tries each of its addresses with `GET /api/v1/health`: first IPv4 addresses on the phone's own subnets (including a hotspot the phone hosts), then other IPv4, then IPv6. It fills in the first address that answers.
3. Tap **Save and continue** and sign in.

If nothing is found, the app says "No hubs found on this network. Enter the address shown by the hub instead." If a hub is found but no address answers: "Found …, but none of its addresses answered."

- The hub must be in LAN mode; it advertises itself as `Nexus hub (<Mac name>)`.
- The app holds a Wi-Fi multicast lock only during the search (permission `CHANGE_WIFI_MULTICAST_STATE`) and always releases it.
- Many hotspots and guest networks block multicast. Enter the address by hand then.

### Enter the address by hand

This always works, and it is the fallback for the other two.

1. Enter the **Host or IP address** (`192.168.1.20`) and the **Port** (`3000`). The app accepts IPv4 addresses, host names and bracketed IPv6 addresses. An `https://` prefix in the host field selects HTTPS; the hub itself serves plain HTTP in the MVP.
2. Tap **Test connection**. The app calls `GET /api/v1/health` and shows "Hub reachable (version 0.1.0)."
3. Tap **Save and continue**, then sign in with the admin you created on the Mac.

### Switching hubs

- If a hub is already set up and you save a different one, by hand or from a link, the app asks first: "Switch hub from A to B? You'll need to sign in again." The second sentence is left out when you already have a session on B. Nothing changes until you tap **Switch**. A link only fills in the form; **Save** does the switch.
- **Sign-ins are kept per hub** (scheme, host and port). Switching from A to B and back to A returns you to A still signed in. A hub's token is only ever sent to that hub.
- Switching stops the realtime connection and clears the cached devices; the new hub's data loads after sign-in.
- `127.0.0.1:3000` over USB ([adb reverse](TROUBLESHOOTING.md#usb-fallback-adb-reverse)) and `192.168.1.20:3000` over Wi-Fi are different hubs to the app, so each needs its own sign-in.

## 5. Using the app

- **Main screen:** devices by type, with controls built from their capabilities. A capability type the app doesn't know shows "Unsupported control" and sends nothing; the device's other controls still work.
- **Device detail menu:** Edit, **History** (the device's commands, newest first, with status and the hub's error message), **Simulate offline** / **Simulate online** for simulated devices, Remove.
- **Main menu:** Groups, Events, **Discover devices** (Scan, then approve with an optional new name, or reject), Change hub, Sign out.
- **Banner:** shows the connection ("Connecting to the hub…", "Connection lost. Reconnecting…", "Session expired. Please sign in again.") and, while connected, the hub's status: "The hub is shutting down…" or "The hub reports a problem. Some features may not work."
- **Commands** carry a fresh idempotency key per tap. If the network drops before an answer arrives, the app retries the same command with the same key (at most 3 attempts in all), so a toggle never flips twice.

### Reconnecting

- While the app is in the foreground it keeps reconnecting with backoff (0.5 s, doubling, capped at 30 s). Android's network callbacks are only hints. When Android reports the network lost, the app pings the hub and keeps the socket if it answers within 5 s. So the app keeps working when the phone hosts the hotspot with mobile data off and Android reports no usable network.
- When a network appears, or the app returns to the foreground, it reconnects at once.
- In the background it never schedules a retry. An open connection is closed 30 s after the app leaves the foreground.
- After close code 4001 (signed out, password reset, session expired) the app stops and asks you to sign in again.

## 6. Plain HTTP on the LAN (accepted risk)

The MVP talks to the hub over plain HTTP and WebSocket. The hub has no TLS, and its address is an arbitrary private IP, so `res/xml/network_security_config.xml` permits cleartext traffic:

```xml
<base-config cleartextTrafficPermitted="true" />
```

Cleartext can't be limited to private address ranges: Android's `domain-config` matches host names and literal IPs, not ranges.

**Risk (ADR-0006, accepted for the MVP):** anyone on the same network can read the traffic, including the session token, and could use that token until it expires or is revoked. To limit it:

- Use LAN mode only on networks you trust (your own Wi-Fi, or a hotspot you control).
- Prefer the phone's own hotspot or the USB fallback (`adb reverse`, [TROUBLESHOOTING.md](TROUBLESHOOTING.md#usb-fallback-adb-reverse)) on shared networks.
- Sign out on the phone, or reset the password on the Mac to sign out every session ([TROUBLESHOOTING.md](TROUBLESHOOTING.md#reset-a-password)).

TLS with a hub-generated certificate, pinned by fingerprint, is the first post-MVP item.

On the phone, each hub's token is encrypted with AES-256-GCM using a key in the Android Keystore, with the hub's address bound into the encryption. App data is excluded from backups and device transfer.

## 7. Not yet checked on a real phone

No phone or emulator was available while Wave 3 was built. These parts are covered by unit and Robolectric tests only, and will be checked on the owner's phone in Wave 5 (NET-001/NET-002):

- opening a `nexus://` link from a camera scan;
- "Find hubs" with the real `NsdManager` and multicast lock;
- Keystore-backed token encryption;
- reconnecting while the phone hosts the hotspot;
- whether newer Android versions need a **local-network permission** for LAN access and discovery ([TROUBLESHOOTING.md](TROUBLESHOOTING.md#android-local-network-permission)).

## 8. If it doesn't connect

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md): macOS firewall, hotspot client isolation, IP changes, and `adb reverse tcp:3000 tcp:3000` over USB.
