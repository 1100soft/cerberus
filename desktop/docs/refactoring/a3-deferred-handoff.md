# A3 · Deferred-account retry eligibility

**Status:** deferred-account checkpoint accepted. A3 remains open.

## Base and scoped patch

Retained worktree `/home/eh930/project/apps/cerberus-a3-deferred`, branch
`refactor/a3-deferred-account`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. The assigned source is the
coordinator checkout with the accepted A3 interrupted-session patch. Its
tracked intake changes are in `/home/eh930/project/apps/cerberus-a3-deferred-base.diff`,
and the untracked refactoring records, A1 mail owner and A2 run preparation
owner were copied. The A3 interruption source and fixture match the retained
reviewed worktree. Intake status and logs are in
`/home/eh930/project/apps/cerberus-a3-deferred-logs/`.
The four-file patch `/home/eh930/project/apps/cerberus-a3-deferred-checkpoint.diff`
passes `git apply --check` against the coordinator checkout. No commit or
integration was made.

## Ownership and ordering

`automationRecovery.ts` owns the deferred run eligibility and account gate.
The run must still have its saved SHA, handoff, CI or mail input, an enabled
current definition, a retained age and due timestamp, and no dismissal,
expired handoff or emitted output. The account key and maximum persisted
non-busy account retry time come from `recoveryAccount` and `accountRetryTimes`.
Unbound runs retain their independent retry eligibility.

The scheduler takes the account time snapshot once per pass and iterates
newest first. A due run blocked by the account gate skips the remaining
recovery branches. It claims an account before the exact-run reservation,
including a failed attempt. The existing catch reads the current blocked
entry and uses `recoveryFor` to compute and persist fresh backoff if that
entry still has a deferred retry. The deferred flags, queue mutation, durable
successor checks, checkpoint writes and dispatch remain with the scheduler.
Both startup maintenance and periodic recovery continue through this facade.

## Verification

From `desktop/`, baseline and final runs exited 0:

- `node scripts/check-automation-recovery.mjs`
- `node scripts/check-automation-maintenance.mjs`
- `node scripts/check-conversation-recovery.mjs`
- `xvfb-run -a /usr/bin/python3 scripts/check-automation-actions.py`

The recovery fixture adds direct coverage for saved input alternatives,
missing or future due times, disabled/dismissed/expired runs, retention,
account-wide persisted delays, and one attempt per account. The WebKit
fixture adds three due runs across two accounts, forces reservation failures,
and verifies newest-first attempts, retained account exclusion and updated
backoff in both the log and retry snapshot. Maintenance and conversation
outputs match the baseline byte for byte. Final `npm run build` passed
(dropdown and stylesheet checks, TypeScript, Vite). Existing Vite warnings
and WebKit DRI3 warnings persisted. Native tests were outside this TS checkpoint.

Port 3000 was owned by the user's running Tauri development session. The
baseline reused its Vite server and isolated XDG browser data. The final
fixture reused that server via a unique temporary ignored `desktop/dist/`
directory containing an exact copy of the isolated worktree's `src` and a
fixture index with a relative module entry and `/src/` fetch prefix. The
fixture used `CERBERUS_FIXTURE_URL` pointing at this index, fresh XDG data,
cache and config directories, and the worktree's updated fixture script.
The served scheduler module was checked for the new eligibility import from
that same prefix. The final fixture reported all assertions passed, emitted
the previously observed WebKit heap teardown diagnostic, and exited 0.
The temporary source and browser directories were removed; the original
Tauri development session remains running. The final production build ran
again after WebKit verification.

Review and integrate the scoped diff against the accepted interruption
checkpoint, then rerun affected checks. Uncertain-delivery recovery is the
next separate checkpoint.


## Coordinator acceptance

Accepted the deferred-account checkpoint and applied the scoped patch.
All changed source and fixture files match the reviewed worktree. On the
integrated tree, the recovery, maintenance and conversation recovery Node
fixtures passed. The build and WebKit action results are recorded in the
implementation handoff and independent review.

Continue A3 with uncertain-delivery recovery. Start with the delivery
eligibility branch of `resumeInterruptedAutomations`. Preserve its position
between due deferred-account retries and interrupted-session recovery.
Leave native reconciliation, receipt checks, and exact-run retry dispatch
with their current owners.
