# A1 · Composite condition candidate checkpoint

**Status:** verified, awaiting coordinator review.

## Base and scoped diff

Retained worktree `/home/eh930/project/apps/cerberus-a1`, branch
`refactor/a1-condition-intake`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. The reviewed source base
comprises this SHA and these sibling patches in order:

1. `cerberus-f2-accepted.diff`
2. `cerberus-a1-architect-base.diff`
3. `cerberus-a1-checkpoint.diff`
4. `cerberus-a1-candidate-checkpoint.diff`

The [previous checkpoint](a1-ci-candidates-handoff.md) records the existing
dirty paths and Architect dependencies. At intake, the pending CI candidate
patch was present in the retained worktree and forward-applicable to the
main checkout. Source base checksums are in the log directory.

Scoped patch:
`/home/eh930/project/apps/cerberus-a1-composite-checkpoint.diff`. It applies
after the four base patches. The worktree is retained without a commit.

## Changes and contracts

- `savedPrompts.ts`: `selectPendingConditionCandidate` selects the saved
  AND row by its existing set index and checks manual exclusion, feedback
  conflict, latest-event quiet time, event completeness and branch-probe
  requirement. `pendingConditionShasMatch` checks push/CI SHA compatibility.
- `tick` retains row ownership/session gating before mailbox eligibility,
  branch resolution and stale-entry recheck before SHA comparison, repository
  busy probing, handoff selection and the final current-definition check.
  Branch rejection discards a row; SHA mismatch leaves it pending.
- Job order, pending map order, one ready row per job per pass, priority and
  equal-priority handoff forks, claims, receipts, recovery and dispatch
  retain their existing sequence.
- `check-ci-automation.py`: extended the push-and-CI case to prove a
  mismatched SHA stays pending until a compatible push arrives.
  `check-handoffs.py` now reports ordered shell calls alongside claim counts.
  Both fixture changes were run against the reviewed source before extraction.

## Verification

From `desktop/`, used `npm run dev -- --host 127.0.0.1 --port 3000 --strictPort`
and a separate temporary XDG data/cache/config directory for each WebKit run.

| Command | Before | After |
| --- | --- | --- |
| `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py` | Pass | Pass |
| `xvfb-run -a /usr/bin/python3 scripts/check-ci-automation.py` | Pass | Pass |
| `xvfb-run -a /usr/bin/python3 scripts/check-saved-prompts.py` | Pass | Pass |
| `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py --benchmark` | Pass | Pass |
| `npm run build` | — | Pass |

All commands exited 0. Ordered comparisons matched after normalizing generated
UUIDs: CI 14 calls and two polls, handoffs nine shell calls with five claims
and five finishes, saved prompts 14 shell calls and two agent calls with the
same selection count. The burst and app-publication benchmarks matched all
operation counts, including five claims, ten forks and 15 finishes per burst.
The build passed dropdown/style checks, TypeScript and Vite. Existing Vite
dynamic import/chunk warnings and WebKit environment DRI3 warnings remain.
The server was stopped. `git diff --check`, scoped patch reverse-apply and
forward-apply against the saved base files passed; the resulting files
matched the worktree byte-for-byte.

Logs and exact ordered comparison:
`/home/eh930/project/apps/cerberus-a1-composite-logs/`.

## Separate follow-up · CI startup recheck

Resolved in the [A1–A4 review](a1-a4-review-handoff.md).

The inherited standalone CI path checks queue identity after the repository
busy probe and before awaiting `recoverCiStartup`. If startup recovery
returns `continue` (including a native `notEligible` response), the receipt
write, deletion and dispatch can proceed without a second identity check.
Record this for separate review: hold a startup retry response, edit or
replace its pending row, return `notEligible`, and verify that stale input
cannot record a receipt, remove the replacement or dispatch. This checkpoint
preserves the existing sequence and does not change startup recovery.

Coordinator review and reconciliation are next. Mail coordination remains
the next separate A1 assignment. Native/live provider checks were outside
this TypeScript checkpoint.
