# A4 · Review approval routing

**Status:** verdict-routing checkpoint accepted. A4 remains open.

## Base and scope

Retained worktree `/home/eh930/project/apps/cerberus-a4`, branch
`refactor/a4-review-verdict`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. Reproduced the accepted
A3 delivery worktree using `/home/eh930/project/apps/cerberus-a4-base.diff`
and its untracked refactoring records, mail dispatch and run preparation
modules. Intake status and verification logs are in
`/home/eh930/project/apps/cerberus-a4-logs/`. The two-file scoped patch
`/home/eh930/project/apps/cerberus-a4-checkpoint.diff` passes
`git apply --check` against the coordinator checkout.

## Owner and contracts

`architectureWorkflow.ts` now owns `reviewApprovalRoute`. It consumes
native-verified approval, inspected commit paths, configured architecture
paths and staged-workflow availability. Native `handoffs.rs` retains
verdict validation and bypass eligibility, including ancestry evidence,
legacy missing verdicts and malformed-present rejection. The pure choice
preserves eligible bypass, staged maintenance, local architecture handoff
and original output routing.

`runSavedPrompt` retains the exact SHA check, native commit inspection,
verdict logging, deferred-output suppression, staging and publication.
Producer completion remains durable before completed-producer handoffs wake
their consumers. The existing blocked/revise verdict reporting paths remain
at their current call sites.

`startArchitectDispatch` registers the scheduler dispatch callback and
starts queue/history recovery. The queue retains the workflow revision,
project, exact branch/SHA, selected handoff and account; dispatch revalidates
the definition and handoff before claiming under the project lease.
The session owner retains interactive/automated permission and checkout
boundaries, transcript provenance, bounded context and outcome recording.

## Verification

Baseline and final, from the desktop directory, exited 0:

- `python3 scripts/check-automation-contracts.py` (2 tests).
- `xvfb-run -a /usr/bin/python3 scripts/check-native-delivery-dispatch.py`
  (15 native calls, 28 mocked model calls both times).
- `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py` (5 claims,
  5 finishes, 9 calls; identical ordered calls, mail routing and receipt
  timeline).

Final `xvfb-run -a /usr/bin/python3 scripts/check-architect-ui.py` passed,
including session selection, transcript and zoom checks. An ad hoc comparison
of 288 combinations of native bypass, local-only, delivery, staged workflow
and inspected/configured paths matched the original runner predicates.

The handoff and Architect UI fixtures reused the existing Vite server on
port 3000 with a temporary ignored dist subdirectory containing the exact
worktree source and relative fixture entry. The scripts were copied with
only the conversation-cache fetch prefix adjusted; isolated XDG directories
and the temporary source were removed after each run. Reproduction wrappers
are in the log directory. Native dispatch uses its own bundled mock server.

Final `npm run build` passed dropdown/style checks, TypeScript and Vite.
Existing DRI3 and Vite dynamic-import/chunk-size warnings persisted.
`git diff --check` passed. Native Rust tests were outside this TS-only
checkpoint; no live workflows or provider calls were used.

Review the scoped patch against accepted A3, integrate after acceptance,
and rerun the affected checks. Further Architect session or queue ownership
work requires its own checkpoint. No checkpoint commit or integration was
made.


## Coordinator acceptance

The scoped routing change is integrated on accepted A3. Both source files
match the reviewed worktree. The automation contract checks and mocked native
delivery dispatch fixture passed on the integrated tree, with 15 native calls
and 28 mocked model calls. Further Architect session and queue work remains
a separate A4 checkpoint.
