# A3 · Uncertain-delivery retry eligibility

**Status:** accepted. A3 is complete.

## Base and patch

Retained worktree `/home/eh930/project/apps/cerberus-a3-delivery`, branch
`refactor/a3-uncertain-delivery`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. The assigned source is the
coordinator checkout with the accepted deferred-account checkpoint. Its
tracked intake changes are in `/home/eh930/project/apps/cerberus-a3-delivery-base.diff`.
Untracked refactoring records, A1 mail dispatch and A2 run preparation were
copied. The affected source and fixtures match the retained reviewed base.
Intake status and verification logs are in
`/home/eh930/project/apps/cerberus-a3-delivery-logs/`.
The four-file patch `/home/eh930/project/apps/cerberus-a3-delivery-checkpoint.diff`
passes `git apply --check` against the coordinator checkout. No commit or
integration was made.

## Ownership and order

`automationRecovery.ts` owns `eligibleDeliveryReconciliation`. It checks
that the saved action is native delivery, the live definition is enabled,
the retry is interrupted or the failure is an uncertain effect, the run is
retained and undismissed, and no automatic resume has already been attempted.
The scheduler evaluates it after deferred-account handling and before
interrupted-session recovery, including the existing `continue` following
attempted reconciliation.

`automationCheckpointRecovery.ts` retains interrupted delivery checkpoint
recovery. `retryBlockedAutomation` retains exact-run reservation, original
handoff reclaim, expiry and active-run checks, successor checkpoint and
recovery acknowledgement. `runSavedPrompt` dispatches with the saved job and
original repository and handoff. Native delivery retains its completed
producer, approval, project, route, receipt and remote verification checks.
No native code or stored schema changed.

## Verification

From `desktop/`, baseline and final commands exited 0:

- `node scripts/check-automation-recovery.mjs`
- `node scripts/check-automation-maintenance.mjs`
- `xvfb-run -a /usr/bin/python3 scripts/check-automation-actions.py`
- `xvfb-run -a /usr/bin/python3 scripts/check-native-delivery-dispatch.py`

Recovery assertions cover interruption and uncertain-effect eligibility,
saved action, live enablement, retention, dismissal and prior attempt.
Maintenance and automation actions outputs match the baseline byte for byte.
The extended native dispatch fixture simulates a completed effect whose
response is lost. It verifies that a disabled definition suppresses recovery;
a changed live route, output list and merge policy cannot alter the saved
retry; and the automatic retry uses the original project, route, approval,
settings and reserved successor. The mocked native receipt is returned as
`alreadyDelivered`, with the original approval run, emission ID and verified
SHA. The successor retains the original input, branch and revision, and the
parent records the recovered successor. A further pass makes no duplicate
attempt. The fixture retains its manual retry coverage and adds one Review
turn and two native calls (baseline 13 native / 27 model, final 15 / 28).

Final `npm run build` passed dropdown and stylesheet checks, TypeScript and
Vite. Existing WebKit DRI3 and Vite chunk/dynamic import warnings persisted.
The native dispatch fixture bundles the actual scheduler with a mocked native
backend and its own ephemeral browser/HTTP server. Rust tests were outside
this TS-only extraction; actual remote reconciliation remains in the existing
native implementation.

The automation actions baseline reused the running Tauri Vite server on port
3000. The final run reused that same server via a temporary ignored
`desktop/dist/` fixture directory holding an exact copy of the worktree's
`src`, an index with a relative module entry and a `/src/` fetch prefix.
`CERBERUS_FIXTURE_URL` pointed at that index; the served module was checked for
the eligibility import from the same prefix. Both runs used isolated XDG data.
Temporary source and browser directories were removed and the original Tauri
session remains running.

Review and integrate this patch against accepted deferred-account recovery,
then rerun affected checks. This completes the three planned A3 eligibility
extractions pending coordinator acceptance.


## Coordinator acceptance · 2026-12-29

Applied the scoped delivery patch after the accepted deferred-account checkpoint.
The integrated source and fixtures match the reviewed worktree. The recovery,
maintenance and mocked native delivery dispatch fixtures passed on the
integrated tree. The dispatch fixture verified reconciliation against the
original approval, route and receipt, with no duplicate attempt on a later pass.
The isolated review records the build and WebKit automation actions results.

All three A3 eligibility checkpoints are now accepted. A4 can start from the
retained delivery worktree or the recorded base and patch. Start with Review
verdict interpretation and the existing routing decision in
`runSavedPrompt`. Keep native verification, checkpoint and publication
ordering, and queue dispatch with their existing owners.
