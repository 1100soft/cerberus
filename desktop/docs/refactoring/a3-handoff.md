# A3 · Exact-session interruption eligibility

**Status:** interrupted-session checkpoint accepted. A3 remains open.

## Base and patch

Retained worktree `/home/eh930/project/apps/cerberus-a3`, branch
`refactor/a3-interrupted-session`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. The assigned source is the
retained accepted A2 worktree, including its tracked changes in
`/home/eh930/project/apps/cerberus-a3-base.diff` and copied untracked
refactoring records, mail dispatch and run preparation owners. Intake status
and verification logs are in `/home/eh930/project/apps/cerberus-a3-logs/`.
The four-file scoped patch is
`/home/eh930/project/apps/cerberus-a3-checkpoint.diff`; `git apply --check`
passed against the coordinator checkout. No commit or integration was made.

## Ownership and ordering

- `automationRecovery.ts` owns interruption evidence and pure automatic
  restart eligibility. The scheduler supplies the current definition, saved
  retry snapshot, live chat evidence, retention limit and current time.
- `automationCheckpointRecovery.ts` uses the shared legacy interruption
  message when reconstructing an interrupted conversation. Its export remains
  available. `savedPrompts.ts` retains the public helpers used by the blocked
  run list, Codex history, manual retry and diagnosis.
- The automatic branch requires the existing interruption marker, saved log
  session or original retry chat session, enabled definition, retained age,
  allowed current and saved modes, and absence of stops, cancellation, mail
  retry input or emitted handoffs. Legacy Copilot timeout evidence still
  supports the existing manual resume hint. The retry operation retains
  its original session verification, expiry check, native attempt reservation,
  durable successor receipt, acknowledgement and supersession behavior.
- Startup maintenance and periodic recovery enter the same scheduler facade.
  The scheduler sorts newest first, claims a context after eligibility and
  checks the prior automatic attempt after claiming it. An already-attempted
  newest eligible entry therefore still suppresses older entries in that
  context. Queue state, checkpoints and dispatch remain with the scheduler.
  Deferred-account and uncertain-delivery branches retain their existing order.

## Verification

From `desktop/`, all baseline and final commands exited 0:

- `node scripts/check-automation-recovery.mjs`
- `node scripts/check-automation-maintenance.mjs`
- `node scripts/check-conversation-recovery.mjs`
- `xvfb-run -a /usr/bin/python3 scripts/check-automation-actions.py`

The final recovery fixture adds direct assertions for saved and chat-only
session evidence, inclusive retention boundary, current and saved modes,
cancellation, dismissal, mail/output exclusions, timeout and legacy markers,
and eligibility before the one-attempt context check. Maintenance,
conversation and WebKit actions logs match the baseline byte for byte.
The actions fixture verifies the original provider session after restart.

Final `npm run build` passed dropdown and stylesheet checks, TypeScript and
Vite. The WebKit DRI3 and Vite dynamic import/chunk size warnings are existing
warnings. The WebKit checks used a worktree Vite server on 127.0.0.1:3000 and
fresh temporary XDG data, cache and configuration directories. The server was
stopped and the port is free. Native tests were outside this TS-only checkpoint.

Review and integrate the scoped patch against accepted A2, then rerun affected
checks. The next A3 checkpoint can extract deferred-account recovery separately.


## Coordinator acceptance · 2026-12-29

Applied the scoped patch to the accepted A2 checkout and confirmed all changed
source and fixture files match the reviewed worktree. Automation recovery,
maintenance and conversation recovery Node fixtures passed on the integrated
tree. Build and WebKit automation actions results come from the isolated
implementation and review.

A3 remains open. Next, extract deferred-account retry eligibility using the
existing account grouping and persisted backoff rules in `automationRecovery.ts`.
The scheduler retains newest-first iteration, per-account attempt tracking,
checkpoint writes and exact-run retry. Uncertain delivery is a separate
checkpoint.
