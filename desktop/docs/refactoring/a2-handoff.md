# A2 · Run preparation

**Status:** accepted.

## Base and patch

Retained worktree `/home/eh930/project/apps/cerberus-a2`, branch
`refactor/a2-run-preparation`, Git base `f9eec47ae8b7151093537b7f69318821def11d33`.
The assigned source base is the main checkout at intake, including the accepted
F1, F2 and A1 checkpoints and pending Architect edits. Its tracked changes are
recorded in `/home/eh930/project/apps/cerberus-a2-base.diff`; the untracked
refactoring records and A1 mail owner were copied as well. The original dirty
path list is in `cerberus-a2-logs/intake-status.txt`. The scoped A2 patch is
`/home/eh930/project/apps/cerberus-a2-checkpoint.diff`. No commit.

## Callers and ownership

The manual project and app dialogs in `SavedPromptsPanel.tsx`, the scheduler's
condition and mail dispatch paths, the Architect queue dispatcher and the
blocked-run retry path all enter `savedPrompts.ts` through `runSavedPrompt`.
The app failure entry point retains its approval and failed-log checks. The
A1 mail callback still enters the same runner for individual Inbox references.
The CLI/file definition adapter continues through the automation store and
scheduler. Restart recovery continues to consume the existing log and retry
schema.

- `automationInputs.ts` resolves typed manual values using the original retry
  flag and value precedence.
- `automationRuns.ts` prepares the event identity and active run context.
- `automationAccounts.ts` owns provider assignment validation and preparation
  of the retry account binding, including queued Architect and disconnected
  Copilot cases. Its saved-definition type now comes from `automationTypes.ts`.
- `automationRunPreparation.ts` owns project target validation, log and retry
  snapshot construction, initial checkout context and shell environment data.
  `automationTypes.ts` owns the app failure context type.
- `savedPrompts.ts` retains the live metadata reads, lease and context lifetime,
  notification timing, checkpoints, dispatch, and error disposition.

## Pinning and ordering

The event identity is calculated before duplicate detection. After eligibility,
mail batch delegation and session lease checks, the runner allocates an attempt
ID (or uses the supplied coordinated ID) and publishes the preparing context
before any asynchronous preparation. Run IDs and event keys serve distinct
purposes. A preparation failure retains the allocated attempt ID in its error
log and retry record. The runner resolves manual input values and script runtime
before project metadata validation, preserving the original failure ordering.
Live or explicit project targets are validated before per-project dispatch.

The prepared log snapshots the original definition and input values, including
the queued account assignment if one exists. The runner persists the dispatch
checkpoint before acknowledging mail or running other external effects. For a
provider turn, assignment is resolved against project/account metadata immediately
before execution. A queued turn or retry validates its original provider/account
binding; a disconnected Copilot identity is retained for actionable recovery.
The provider retry record carries the resolved account and script runtime as
applicable. Before a provider call, the runner checkpoints the retry snapshot
with the selected conversation ID.

Architecture handoffs can replace the event revision using verified native
metadata. An exact retry conversation supplies the initial checkout context;
otherwise the event SHA, CI SHA or branch ref supplies the initial revision.
The runner resolves HEAD where the existing prompt path requires it. Compatible
shared-session selection can retain the existing checkout run ID and request a
refresh for a new turn. An interrupted retry preserves the prior session and
checkout. The tracking attempt ID is independent of a retained checkout ID.
Provider session selection and verdict dispatch remain with the runner for A4.

All durable writes, notifications, incoming-handoff completion or release,
active-context and project-working cleanup, and execution failure disposition
still occur at the original boundaries. The extraction changes no stored fields
or public runner signatures.

## Verification

From `desktop/`, baseline and final runs passed:

- `node scripts/check-automation-inputs.mjs`
- `xvfb-run -a /usr/bin/python3 scripts/check-automation-actions.py`
- `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py`

The final handoff fixture adds an invalid required manual input with a claimed
handoff. It checks the retained retry input, no shell dispatch, one claim finish,
no active context leak and preserved enablement. The first extended run failed
because it counted calls through mocks replaced by previous fixture sections;
the independent preparation mocks corrected that fixture and the rerun passed.
The original ordered handoff outcome and mail receipt timeline are identical
before and after. The actions fixture covers concurrent contexts, immutable
manual inputs, original account, exact restart session and errors. Its final run
reported the previously observed WebKit heap teardown diagnostic after passing
and exited 0.

Additional final checks passed:

- `npm run build` (dropdown/style checks, TypeScript and Vite)
- `node scripts/check-conversation-recovery.mjs`
- `node scripts/check-inbox-triage.mjs` (updated the moved source boundary)
- `node scripts/check-automation-recovery.mjs`
- `xvfb-run -a /usr/bin/python3 scripts/check-saved-prompts.py`

The WebKit fixtures used a Vite server on 127.0.0.1:3000 and isolated temporary
XDG data, cache and config directories. The server was stopped. The existing
Vite chunk/dynamic import and WebKit DRI3 warnings persisted. Native tests were
outside this TypeScript extraction. Logs are in
`/home/eh930/project/apps/cerberus-a2-logs/`.

Review the scoped patch against the accepted A1 base, then integrate and rerun
the affected checks. A3 can start after A2 acceptance.

## Coordinator acceptance · 2026-12-29

Integrated the scoped A2 patch on the accepted A1 checkout. The applied files
matched the reviewed worktree before this acceptance note. The coordinator
reran the automation input, recovery and Inbox Node fixtures, plus the WebKit
automation actions and handoff fixtures. All passed. The independent review
reports a passing build and a saved-prompts rerun after an editor zoom assertion.
The existing teardown diagnostic remains tracked under F3.

For A3, use the retained A2 worktree or reproduce its source from the recorded
base and scoped patch. Start with the exact-session interruption eligibility
branch in `resumeInterruptedAutomations`. Keep deferred-account and uncertain
delivery paths for separate checkpoints.
