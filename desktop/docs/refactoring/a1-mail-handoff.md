# A1 · Mail arrival and manual Inbox coordination

**Status:** verified, awaiting coordinator review.

## Base and patch

Retained worktree `/home/eh930/project/apps/cerberus-a1`, branch
`refactor/a1-condition-intake`, Git base
`f9eec47ae8b7151093537b7f69318821def11d33`. The reviewed source base is
that SHA with these sibling patches applied in order:

1. `cerberus-f2-accepted.diff`
2. `cerberus-a1-architect-base.diff`
3. `cerberus-a1-checkpoint.diff`
4. `cerberus-a1-candidate-checkpoint.diff`
5. `cerberus-a1-composite-checkpoint.diff`

The [composite handoff](a1-composite-handoff.md) records the preceding source
and fixture changes and the inherited CI startup gap. The reviewed composite
patch was present in the worktree at intake. Source and fixture checksums
are in the log directory. Scoped patch:
`/home/eh930/project/apps/cerberus-a1-mail-checkpoint.diff`. No commit.

## Owner and preserved contracts

`desktop/src/lib/automationMailDispatch.ts` owns the shared mail arrival
selector, automatic polling pass and health, mailbox eligibility, reference-only
Inbox snapshot pagination, and per-project manual batch exclusion. Polling and
manual Inbox use the existing `emailPrecedence.ts` and `feedbackFolders.ts`
rules for recipient/state, priority, folder scope, legacy paths and partial
coverage. Manual batches preserve the snapshot order, automatic standalone
feedback winners and ties, handled checks, manual fallback and blocked-message
pause. Polling retains the original config and definition rechecks,
subscription acknowledgement order, error backoff and notice cooldown.

`savedPrompts.ts` supplies the `MailDispatchRuntime` callbacks for live
project scope, feedback start-time updates, pending row checks, queued event
publication, scheduler wakeup and one-message dispatch. Its public
`pollFeedback`, `collectInboxReferences`, `mailboxEligible` and
`projectMailboxEnabled` entry points remain available. The scheduler owns
timers, config-change wakeups, composite dispatch and individual run
preparation/checkpoints. The manual branch delegates after the existing run
eligibility checks.

## D2 boundary

D2 should build on the reviewed `automationMailDispatch.ts` caller boundary
and the shared `feedbackFolderPaths.ts` resolver (re-exported by
`feedbackFolders.ts`). Its list/poll/handled/ack requests flow through
`feedback.ts` to the native mailbox operations. The mail owner acknowledges
a non-selected subscription at poll time; the selected automatic run
acknowledges after the durable dispatch checkpoint in `runSavedPrompt`.
Composite priority suppression acknowledgements remain in `tick`.
Manual fallback runs keep their existing no-ack behavior. Screened expense
route preparation, native mail moves and uncertain-effect reconciliation
remain with the runner/native effect owners. Preserve UIDVALIDITY, receipt
identity, provider scope and folder compatibility at those boundaries.

D2 may now trace native folder and receipt operations against this caller
after coordinator acceptance, following the D2 brief and its native regression
cases.

## Verification

From `desktop/`, ran the following commands on both source versions:

| Command | Before | After |
| --- | --- | --- |
| `node scripts/check-inbox-triage.mjs` | Pass | Pass |
| `xvfb-run -a /usr/bin/python3 scripts/check-feedback.py` | Pass | Pass |
| `xvfb-run -a /usr/bin/python3 scripts/check-saved-prompts.py` | Pass | Pass |
| `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py` (extended) | Pass | Pass |
| `npm run build` | — | Pass |

Original handoff fixture also passed before editing. The extended fixture
adds equal-priority Inbox route order, duplicate batch exclusion, receipt
sequence and failed-receipt batch pause. The Node fixture now reads the moved
collector and existing installation function from their owners.

All commands exited 0. Ordered outcomes matched: 14 saved-prompt shell calls
with context (generated IDs normalized), two agent calls, nine handoff calls,
five claims and five finishes, 11 mail route selections, 12 subscription
receipts and the same tied/blocked Inbox timeline. The feedback fixture
asserted durable automatic acknowledgement, replay protection, manual no-ack,
folder compatibility, polling health and recovery behavior. The baseline
saved-prompts fixture reported a native heap diagnostic after successful
results and exited 0; its post-edit run exited 0 without the diagnostic.
Build passed dropdown/style checks, TypeScript and Vite with existing dynamic
import/chunk warnings. WebKit emitted environment DRI3 warnings.

Fixtures used Vite on port 3000 (`npm run dev -- --host 127.0.0.1 --port 3000 --strictPort`)
and separate temporary XDG data/cache/config directories per run. The server
was stopped. `git diff --check` and patch reverse/forward checks passed, with
the reproduced source files byte-identical to the worktree. Logs and exact
outcome comparison are in `/home/eh930/project/apps/cerberus-a1-mail-logs/`.

Coordinator review is next. The separately recorded CI startup queue-identity
recheck gap remains for its own fix. Native/live mailbox effect checks belong
to D2.


## Coordinator acceptance

A1 is accepted. The main working tree contains the CI matching, pending CI
selection, composite readiness and mail coordination checkpoints. The final
source and fixture changes match the reviewed A1 worktree. The retained
worktree and ordered patches record the accepted checkpoint for A2 and D2.

A2 starts with run preparation in `runSavedPrompt`. Reuse the existing account,
input and run-context owners. D2 uses `automationMailDispatch.ts` as its
TypeScript caller boundary. The inherited CI startup queue-identity recheck
remains a separate functional follow-up. The WebKit teardown diagnostic remains
recorded for F3.
