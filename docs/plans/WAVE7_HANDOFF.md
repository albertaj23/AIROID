# Wave 7 hand-off prompts

Copy one of these into a fork of the project chat. The plan is [WAVE7_PLAN.md](WAVE7_PLAN.md); the cards are in [TASK_LEDGER.md](../TASK_LEDGER.md), "Wave 7".

**Before you start:** pasting a prompt approves decisions D1–D6 in plan §1, and lets the agent commit locally. It does not allow pushing. To change a decision, edit §1 first.

## A. One agent does everything (recommended)

```text
You are the implementation agent for Wave 7 of AIROID (NEXUS), in the project folder.
You have full autonomy inside this project folder: decide, build, test and commit locally without
asking. I approve decisions D1-D6 and the five packages, exactly as pinned, in docs/plans/WAVE7_PLAN.md.

Read first, in full: docs/plans/WAVE7_PLAN.md, docs/AGENT_GUIDELINES.md, the "Wave 7" cards in
docs/TASK_LEDGER.md, and docs/design/AIROID_DESIGN.md sections 2, 3, 7, 9.4, 13 and 16.

Step 0: create integration/wave-7 from the tag sec-r12-green, and commit the two WAVE7 files in
docs/plans and the ledger changes that are already in the working tree.

Then do the cards one at a time, in the order in plan section 7 ("One agent"). For each card:
1. Branch feature/<ID> from integration/wave-7.
2. Write the tests listed for the card. For access rules and codes, write them before the code.
3. Implement only what the card says. Look at every changed screen yourself in Chrome: Night and
   Daylight, 375 px and 1440 px, reduced motion on and off.
4. Run scripts/verify.sh --level merge and scripts/check-scope.mjs <ID> integration/wave-7.
5. Write docs/ledger-notes/<ID>.md, merge into integration/wave-7, tag w7-<ID>-green, and update
   the ledger row. Then start the next card.

Stop and ask me only if: a check fails after three honest attempts; an existing security or access
test would have to be weakened; the CSP or a budget would have to be loosened; you need a package
that is not in the plan; the upgrade would lose or rebuild existing data; or the code contradicts
the plan.

Never: push or publish; use port 3000 or the repo's data/ folder; stop a process you did not start;
skip the pre-commit hook; put real credentials or access codes in code, logs or commits; report
something as working that you have not run.

Finish with QA-003 and the full gate green twice. Then tell me what works, what does not, and what I
need to test myself. Leave main and develop as they are: I decide when to merge.
```

## B. Several agents, one card each

Run FND-001 first. After that, at most three at once, following the arrows in plan §7. One person or agent merges the cards, one by one.

```text
You are the agent for card <ID> of Wave 7 of AIROID (NEXUS). Work in your own git worktree, on branch
feature/<ID>, created from integration/wave-7. You have full autonomy within this card.

Read first: docs/plans/WAVE7_PLAN.md sections 1, 2, 6 and 8 and every section your card names,
docs/AGENT_GUIDELINES.md, and card <ID> in docs/TASK_LEDGER.md. Change only the paths it allows.

Write the card's tests, implement it, look at every changed screen yourself, then run
scripts/verify.sh --level merge and scripts/check-scope.mjs <ID> integration/wave-7. Write
docs/ledger-notes/<ID>.md and commit. Do not merge and do not push.

If the code contradicts the plan, or you need another path, package, weaker security test, looser
CSP or bigger budget, write a CCR in your notes and stop. Never use port 3000 or the repo's data/
folder, and never stop a process you did not start. Report what you ran, and what you could not test.
```

## C. After the wave

```text
Review integration/wave-7 against docs/plans/WAVE7_PLAN.md. Try to break it as three people: a
stranger who only signed up, an admin of another network, and a member who was just removed. Check
every route and the WebSocket. Report problems with steps to reproduce; do not fix them.
```
