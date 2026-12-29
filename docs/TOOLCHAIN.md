# Toolchain (pinned in Wave 0, F-001/F-004/F-005)

Recorded 2026-12-23. Lockfiles are authoritative: `pnpm-lock.yaml`, `android/gradle/libs.versions.toml`, `android/gradle/wrapper/gradle-wrapper.properties`.

## Host
| Tool | Version | Notes |
|---|---|---|
| macOS | 26.2 (arm64) | |
| Node.js | v26.13.0 | |
| pnpm | 12.30.1 | build scripts allowed only for `esbuild` (pnpm-workspace.yaml `allowBuilds`) |
| JDK for Android | openjdk version 17.0.21.1 2026-11-17 | `scripts/env.sh` exports `JAVA17_HOME`; system JDK 25 is not used for Android |
| Gradle | 9.9.4 (wrapper) | |
| Android SDK | `/opt/homebrew/share/android-commandlinetools` | platforms: android-36 android-37.0 ; build-tools 37.0.0 ; platform-tools (adb 1.0.41) |
| gitleaks | 8.30.1 | secret scan in pre-commit and G2 |

## TypeScript packages
| Package | Version |
|---|---|
| typescript | 6.0.3 (pinned ~6.0: typescript-eslint does not support TS 7 yet) |
| eslint / typescript-eslint | 10.17.0 / 8.77.0 |
| prettier | 3.10.3 |
| vitest | 5.1.2 |
| dependency-cruiser | 18.9.1 |
| zod | 4.6.7 |
| fastify | 5.12.10 |
| @fastify/static · cookie · rate-limit · websocket | 11.0.0 · 11.1.6 · 11.3.1 · 11.3.8 |
| fastify-type-provider-zod | 7.0.0 |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 |
| better-sqlite3 | 13.2.0 (prebuilt binary loads on Node 26; SQLite 3.54.1, so the `node:sqlite` fallback in ADR-0001 is not needed) |
| @node-rs/argon2 | 2.2.2 |
| ulid · bonjour-service | 3.0.2 · 1.4.4 |
| react / react-dom | 19.3.1 / 19.3.1 |
| react-router · @tanstack/react-query | 8.5.5 · 5.108.9 |
| vite · @vitejs/plugin-react | 8.4.5 · 6.3.1 |
| msw · jsdom · @testing-library/react | 3.0.13 · 31.3.0 · 16.3.3 |
| @playwright/test · autocannon · ws · fast-check | 1.66.1 · 9.0.0 · 8.23.4 · 5.0.1 |

## Android (android/gradle/libs.versions.toml)
AGP 9.5.3 · compileSdk/targetSdk 37 · minSdk 26 · Java 17 · Retrofit 3.0.0 · OkHttp 5.5.1 · Gson 2.15.0 · AppCompat 1.8.0 · Material 1.14.0 · Lifecycle 2.11.1 · RecyclerView 1.4.0 · JUnit Jupiter 6.1.3 (core) · JUnit 4.13.2 + Robolectric 4.18.1 (app, Robolectric SDK pinned to 35) · Espresso 3.7.0
