# Stability Log

## Performance runs (G10 load, TST-002)

20 WS clients (10 cookie, 10 Bearer) + about 50 rps REST for 30 s against a production hub on this Mac (10 cores), other agents running. Budgets: NFR-PERF-01 REST p99 ≤ 500 ms with 0 errors; NFR-PERF-02 command → `device:updated` p95 ≤ 1000 ms with 0 lost; NFR-PERF-03 0 seq gaps, 20/20 connected.

| When (UTC) | Commit | Load avg | REST p50/p95/p99 (max) ms | Errors | Cmd → WS p50/p95/max ms | Lost/gaps/connected | Hub RSS MB, heap after GC MB | Result |
|---|---|---|---|---|---|---|---|---|
| 20261223T162741Z | feature/TST-002 4735a34 | 9.46 | 4.0/101.5/152.8 (261) | 0/1620 | 54.1/61.9/74.5 | 0/0/20 | 217→201, 27→29 | PASS |
| 20261223T162812Z | feature/TST-002 4735a34 | 6.39 | 7.6/104.2/154.3 (273) | 0/1621 | 59.2/62.1/99.8 | 0/0/20 | 233→220, 27→25 | PASS |
| 20261223T162843Z | feature/TST-002 4735a34 | 4.54 | 8.2/107.6/160.5 (223) | 0/1620 | 59.5/72.8/75.3 | 0/0/20 | 233→219, 27→25 | PASS |
| 20261223T163234Z | integration/wave-4 (TST-002 merged) | 9.04 | 4.0/104.0/152.0 (212) | 0/1621 | 53.3/59.8/89.8 | 0/0/20 | 237→222, 29 | PASS |

## Gate runs

One row per `verify.sh` run at merge or full level (EXECUTION_PLAN §7.1). ✓ pass · ✗ fail · – skipped.

| When (UTC) | Commit | Level | Scope | Result | Time | Gates |
|---|---|---|---|---|---|---|
| 20261223T053507Z | uncommitted+dirty | merge | backend | PASS | 5s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T054821Z | uncommitted+dirty | merge | all | PASS | 15s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T054915Z | 7d85245 | merge | all | PASS | 8s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T060723Z | dedc16b+dirty | merge | all | FAIL | 17s | G0✓ G1✓ G2✗ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T060759Z | dedc16b+dirty | merge | all | PASS | 15s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T060837Z | 058af2b | merge | all | PASS | 11s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T061434Z | 3e4beea+dirty | merge | all | PASS | 11s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T061627Z | d169471+dirty | merge | backend | FAIL | 7s | G0✓ G1✓ G2✗ G3✗ G4✗ G5✓ G6✓ G7✓ |
| 20261223T061645Z | d169471+dirty | merge | backend | PASS | 7s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T061656Z | d169471+dirty | merge | all | PASS | 11s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T062011Z | bdaebe9+dirty | merge | all | PASS | 13s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T063709Z | 2ec8f96 | merge | all | PASS | 11s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T063930Z | dea9630 | merge | all | PASS | 15s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T064119Z | dea9630+dirty | merge | all | PASS | 15s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T064835Z | c6e683a | merge | all | PASS | 20s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T065235Z | b06f60e | merge | all | PASS | 17s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T065357Z | b06f60e+dirty | merge | all | PASS | 19s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T065803Z | 3a08b9b | merge | all | PASS | 19s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T065841Z | 3a08b9b+dirty | merge | all | PASS | 18s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T082638Z | b47c0d3+dirty | merge | all | FAIL | 30s | G0✓ G1✓ G2✗ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T082717Z | b47c0d3+dirty | merge | all | FAIL | 18s | G0✓ G1✓ G2✗ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T082758Z | b47c0d3+dirty | merge | all | PASS | 21s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T083147Z | 2c45836+dirty | merge | all | PASS | 22s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T090952Z | dc4862d | full | all | PASS | 58s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8– G9– G10– G11– G12– |
| 20261223T091148Z | 20f36e6+dirty | full | all | PASS | 22s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8– G9– G10– G11– G12– |
| 20261223T091542Z | 9cb2937+dirty | full | all | PASS | 23s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8– G9– G10– G11– G12– |
| 20261223T151902Z | d01fdbe | merge | all | PASS | 28s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261223T152738Z | 7d40886+dirty | full | all | PASS | 24s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8– G9– G10– G11– G12– |
| 20261223T152833Z | 7d40886+dirty | full | all | PASS | 35s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9– G10– G11– G12– |
| 20261223T153017Z | 213cf82+dirty | full | all | PASS | 39s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9– G10– G11– G12– |
| 20261223T154050Z | d65b21b+dirty | full | all | PASS | 72s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10– G11– G12– |
| 20261223T155052Z | d1e2325 | full | all | FAIL | 45s | G0✓ G1✓ G2✓ G3✓ G4✗ G5✓ G6✓ G7✓ G8✓ G9✓ G10– G11– G12– |
| 20261223T155203Z | d1e2325+dirty | full | all | PASS | 44s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10– G11– G12– |
| 20261223T155319Z | 9c95538 | full | all | PASS | 40s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10– G11– G12– |
| 20261223T160749Z | 235e5b2 | full | all | PASS | 45s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10– G11– G12– |
| 20261223T163320Z | c37825b+dirty | full | all | PASS | 79s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G11✓ G10✓ G12– |
| 20261223T164228Z | cc25b79+dirty | full | all | PASS | 111s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261223T164529Z | 36276b6 | full | all | PASS | 106s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261223T170228Z | 957d679 | full | all | PASS | 158s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261223T170511Z | 957d679+dirty | full | all | PASS | 155s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261223T175445Z | a4d91f6+dirty | full | all | FAIL | 148s | G0✓ G1✓ G2✓ G3✓ G4✗ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261223T175831Z | a4d91f6+dirty | full | all | FAIL | 131s | G0✓ G1✓ G2✓ G3✓ G4✗ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261223T180249Z | 6aaf97c | full | all | PASS | 168s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T060714Z | acc5cd8 | full | all | PASS | 172s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T061316Z | 067d6a6 | full | all | PASS | 238s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T062310Z | 3a9969c | merge | all | PASS | 98s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261224T070919Z | d6cbe27+dirty | full | all | PASS | 179s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T071634Z | b280a0b | merge | all | PASS | 96s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261224T072507Z | b280a0b+dirty | full | all | PASS | 186s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T075147Z | 3f787f1+dirty | full | all | FAIL | 170s | G0✓ G1✓ G2✗ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T114247Z | d6dfb45 | full | all | PASS | 183s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T214419Z | 406423e | full | all | PASS | 233s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T220225Z | a07503a | full | all | PASS | 177s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T221458Z | 1b65bfd | full | all | PASS | 308s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T222304Z | 8b44521 | full | all | PASS | 253s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T222915Z | 60e618b | full | all | PASS | 195s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T223347Z | a16ffdc | full | all | PASS | 199s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T230836Z | 6cff440 | full | all | FAIL | 190s | G0✓ G1✓ G2✓ G3✓ G4✗ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261224T231319Z | 17095b2 | full | all | PASS | 207s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T065726Z | 381fbf7 | full | all | PASS | 222s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T072309Z | b02c463 | full | all | PASS | 221s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T082611Z | 4ac821e+dirty | full | all | FAIL | 332s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✗ G9✓ G10✓ G11✓ G12– |
| 20261225T083231Z | 4ac821e+dirty | full | all | PASS | 316s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T084354Z | 021928c | full | all | FAIL | 2259s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✗ G9✓ G10✓ G11✓ G12– |
| 20261225T092133Z | 021928c+dirty | full | all | FAIL | 376s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✗ G9✓ G10✓ G11✓ G12– |
| 20261225T124108Z | b1e06c6 | full | all | PASS | 328s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T124636Z | b1e06c6+dirty | full | all | PASS | 327s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T131558Z | 38f613d | full | all | FAIL | 396s | G0✓ G1✓ G2✓ G3✓ G4✗ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T134045Z | 7b75368+dirty | merge | android | PASS | 11s | G0✓ G1– G2✓ G3✓ G4✓ G5✓ G6– G7– |
| 20261225T134402Z | 6f7af68+dirty | merge | web | PASS | 100s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261225T140323Z | c4b609e+dirty | full | all | PASS | 380s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261225T141714Z | 2526718+dirty | full | all | PASS | 389s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261226T024233Z | bd41d82 | merge | all | PASS | 164s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261226T025151Z | 0d8648f+dirty | merge | android | PASS | 11s | G0✓ G1– G2✓ G3✓ G4✓ G5✓ G6– G7– |
| 20261226T030316Z | b98f9f0+dirty | merge | web | PASS | 86s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261226T032411Z | d208af7+dirty | full | all | FAIL | 489s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✗ G9✓ G10✓ G11✓ G12– |
| 20261226T034029Z | 688b454+dirty | full | all | PASS | 412s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261226T044211Z | 132b428 | merge | web | PASS | 97s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ |
| 20261226T045354Z | 77c9cbd+dirty | full | all | PASS | 442s | G0✓ G1✓ G2✓ G3✓ G4✓ G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261226T192711Z | 49f671f | full | all | PASS | 589s | G0✓ G1✓ G2✓ G3✓ G4✓ G4py– G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
| 20261229T090130Z | f12d50f | full | all | PASS | 838s | G0✓ G1✓ G2✓ G3✓ G4✓ G4py– G5✓ G6✓ G7✓ G8✓ G9✓ G10✓ G11✓ G12– |
