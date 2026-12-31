# A1 · Pending CI candidate selection checkpoint

**Status:** verified, awaiting coordinator acceptance.

## Base and scoped diff

Retained worktree `/home/eh930/project/apps/cerberus-a1`, branch
`refactor/a1-condition-intake`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. The accepted source base is
that SHA with the sibling patches applied in order:

1. `cerberus-f2-accepted.diff`
2. `cerberus-a1-architect-base.diff`
3. `cerberus-a1-checkpoint.diff`

The [accepted first checkpoint](a1-handoff.md) records its existing dirty
paths and pending Architect dependencies. Both shared source files matched
the accepted main checkout before this extraction. The new patch,
`/home/eh930/project/apps/cerberus-a1-candidate-checkpoint.diff`, applies
on top of the accepted checkpoint. No checkpoint commit was made.

## Changes

- `desktop/src/lib/savedPrompts.ts`: extracted synchronous
  `selectPendingCiCandidate` for standalone pending CI entries. It reports
  discard, defer, or candidate with the selected job and idle-repository
  requirement. It reuses `ciRunMatchesBranchAndTime`, the existing composite
  rule and exact running-context lookup. The scheduler continues to own the
  conditional asynchronous busy probe, queue identity recheck, startup
  recovery, receipt write, removal and dispatch, in existing order.
- `desktop/scripts/check-ci-automation.py`: added coverage for retention
  while the repository is busy and a definition edit during a held busy probe.
  The stale event must neither dispatch nor receive a handled receipt, and
  a fresh observation can dispatch under the updated definition.

CI intake, composite candidate selection, handoff claims, priority, retry
and receipt identities retain their existing control flow. In particular,
the pending selector checks the primary CI trigger and branch/time as before;
conclusion and scope matching remain at intake. The synchronous selector
introduces no additional await for notifications or prompts.

## Verification

From the worktree's `desktop/`, started
`npm run dev -- --host 127.0.0.1 --port 3000 --strictPort`. Each WebKit run
used a fresh temporary XDG data/cache/config directory.

| Command | Accepted source | Checkpoint |
| --- | --- | --- |
| `xvfb-run -a /usr/bin/python3 scripts/check-ci-automation.py` (original) | Pass, 12 dispatches | Same ordered 12-dispatch prefix in extended fixture |
| `xvfb-run -a /usr/bin/python3 scripts/check-ci-automation.py` (extended) | Pass, 14 dispatches | Pass, 14 dispatches |
| `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py` | Pass | Pass |
| `npm run build` | — | Pass |

All extended CI calls match in order, including repository, script and
context after normalizing generated UUIDs; polling count is two in both runs.
Handoff results match exactly (five claims, five finishes, nine calls).
The build passed dropdown/style checks, TypeScript and Vite, with the existing
dynamic import and chunk size warnings. WebKit emitted environment DRI3
warnings. All commands exited 0. `git diff --check`, patch forward-apply
check against main and reverse-apply check against this worktree passed.
The test server was stopped. Logs and the ordered outcome comparison are in
`/home/eh930/project/apps/cerberus-a1-candidate-logs/`.

## Remaining risks and next step

The inherited scheduler sequence rechecks queue identity after the repository
busy probe; startup recovery has its own current-definition guard before
retrying, but a return of `continue` is followed by the existing receipt
and dispatch sequence without a second queue-identity check. This checkpoint
preserves that behavior. The new fixture exercises definition invalidation
during the busy probe. Live provider and native checks were outside this
TypeScript checkpoint.

Coordinator review and reconciliation of this patch is next. A1 mail
coordination remains a separate assignment.
