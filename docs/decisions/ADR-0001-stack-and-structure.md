# ADR-0001 — Technology stack and package structure
**Status:** Accepted (H1, 2026-12-23)

## Context
The SRS fixes Node/TypeScript + Fastify, SQLite + Drizzle, React, and a native Java Android app. It leaves versions, the Android architecture and the SQLite driver open.

## Decision
- Node 26 (LTS line, already installed), pnpm workspaces, strict TypeScript.
- SQLite in WAL mode through `better-sqlite3` and Drizzle. If `better-sqlite3` can't be built or loaded on Node 26 (checked in F-004), switch to the built-in `node:sqlite` behind the same repository ports. No code outside `backend/src/database` may notice the switch.
- Android: JDK 17 Gradle toolchain (the system JDK 25 is not used for Android builds), Java 17 source, minSdk 26 (Android 8.0), compileSdk and targetSdk set to the latest stable. Two modules:
  - `:core`: pure Java (Retrofit, OkHttp, Gson); networking, realtime, store, reconnect.
  - `:app`: Android UI only (MVVM, ViewModel/LiveData, Material Components).
- All versions are pinned in Wave 0 and recorded in `docs/TOOLCHAIN.md`.

## Consequences
- `:core` can be tested on the JVM against a real server, so cross-client sync (AC7) is tested automatically without an emulator.
- minSdk 26 covers almost all phones in use and keeps Java 8+ APIs and modern Keystore available.

## Addendum Wave 0
- `better-sqlite3` 13.2 loads on Node 26 (SQLite 3.54.1). The `node:sqlite` fallback is not needed.
- TypeScript is pinned to ~6.0, because typescript-eslint 8.x does not support TS 7.
- Robolectric runs app unit tests at SDK 35. The app compiles and targets SDK 37. Versions are recorded in `docs/TOOLCHAIN.md`.
