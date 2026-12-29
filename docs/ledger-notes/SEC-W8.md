# SEC-W8 Fix the QA-004 findings

F-1 to F-7 and F-15 are fixed. What changed and which test covers it: `docs/security/WAVE8_THREAT_MODEL.md`, Findings. No contract, migration or dependency change. The `it.fails` tests are now `it`.

## Decisions to judge
1. Linking Google to an existing account ends its expiry, also for an unconfirmed online sign-up (F-4: "only the new-account path must not clear it"). The F-15 wording "linking Google then gives 7 days" points the other way; keeping the account was chosen, because removal cannot be undone.
2. The first confirmed address gives 7 days online, whether the person confirms it or an admin sets it. Changing it again does not extend. "Send again" does not extend the 48 hours, so a resent link can outlive its account.
3. The two daily limits per client address apply in both modes: no existing test or harness run broke on them.
4. The mail parts are floors of 60% and 30%, and the rest is what is left, so invitations and notices have 10 a day at the default cap. A cap under 4 leaves no public reset mail.
5. A socket refused at registration (upgrades arriving together) closes with 1013, which is not in `WS_CLOSE`. The web client treats it as any other close.
6. `POST /auth/email` now also refuses if the password changed while it was being checked.

## Test changes
- `recovery.test.ts`: the verification share is 60%, not 70%.
- `ws.test.ts`, slow consumer: the loop yields every 2 messages (was 4), so the healthy client stays under 256 KiB. Same assertions.
- `hosted-attacks.test.ts`: the F-5 attack skips the self-verify when a plus address is no longer mailed; the share test uses distinct addresses.

## Web (read only)
A refused upgrade reaches `RealtimeClient` as close 1006, which reconnects with backoff (0.5 to 30 s). The page shows "reconnecting" and keeps its REST data; it does not say why. No change needed.

## Found on the way
`ws` 8.23 already bounds unanswered protocol pings (`maxPendingAutoPongs`, 60), so the hub adds nothing for them.

## Limits of the evidence
The built-hub memory test grew 13 MB with the fix. Its memory bound (200 MB) is generous and did not by itself fail with the limits removed (37 MB); its "slow consumer" assertion did.

## Results
- `scripts/verify.sh --level merge --scope all`: PASS in 199s (G4py skipped, no Python 3.10 with cryptography), report `reports/verify-20261229T082638Z.json`.
- Browser suite, chromium: 121 passed, 3 skipped.
- Hosted load: 20 people, 40 sockets, none closed, 0 errors, p95 63 ms, peak 352 MB.
- The pre-commit hook for these notes failed once: `harness/tests/security/hosted.test.ts` "does not start with unsafe settings" timed out at 15 s with a load average of 48; alone it passed (3 tests, 2 s).
- Not tried: Railway, Linux, Windows, a phone.
