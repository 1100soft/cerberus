# A1 · CI condition matching checkpoint

**Status:** first checkpoint accepted.

## Base and scope

- Assigned Git base: `f9eec47ae8b7151093537b7f69318821def11d33`.
- Worktree: `/home/eh930/project/apps/cerberus-a1`, branch `refactor/a1-condition-intake`. No commit.
- Base composition, in order: apply sibling `cerberus-f2-accepted.diff` (accepted F1/F2), then `cerberus-a1-architect-base.diff`. The latter captures pending Architect edits to `savedPrompts.ts`, `agentChats.ts`, `types.ts`, `check-conversation-recovery.mjs` and `native-delivery-dispatch-fixture.ts`. Their diffs matched the main checkout before A1 edits.
- Scoped code patch: `/home/eh930/project/apps/cerberus-a1-checkpoint.diff`, applicable after both base patches. Hand this patch and the base composition to the coordinator for reconciliation.

At intake the main checkout was dirty in those five Architect paths, `desktop/src/lib/automationDefinition.ts`, root and desktop and docs README files, `desktop/docs/{architecture,automation-config,modularization}.md`, `desktop/docs/automation-efficiency/README.md` and the untracked `desktop/docs/refactoring/` directory. The pending documentation outside the accepted F1/F2 patch remains in the main checkout.

## Caller and owner inventory

- `App.tsx` starts the scheduler. Its hosted CI poller (`automationHostedPolling.ts`) supplies run facts to `recordAutomationCiRuns`; project eligibility is checked both at polling and intake. Local commit intake and hosted push/pull-request events enter through `recordConditionEvent`.
- `recordConditionEvent` filters enabled composite jobs by trigger, project, content and branch, queues writes and wakes `tick`. `queueConditionEvent` maps events to matching AND rows in definition order, retaining separate CI attempts and singleton commit identities. Non-CI events can complete compatible CI rows. Architect queue writes persist before dispatch.
- `tick` revalidates standalone CI, probes handoffs, checks complete composite rows and matching SHAs, then handles priorities, claims, queue cleanup, receipts and dispatch. These effect sequences also govern restart and recovery.

CI matching now lives in `automationDefinition.ts`. `matchingCiCondition` uses the normalized condition sets via `automationConditions` for conclusion matching. `ciRunMatchesBranchAndTime` shares the existing branch and completion-time rules between CI intake and standalone pending revalidation. The branch pattern matcher moved beside its parser and is re-exported from the scheduler facade for existing consumers.

Preserved contracts include legacy trigger normalization, AND/OR separation, branch exclusions, timestamp truncation, CI conclusion categories, project scope, oldest-first run traversal, attempt deduplication, supersession, and priority and claim ordering. Candidate selection and mail coordination are scheduled for later checkpoints.

## Verification

From `desktop/` in the isolated worktree:

- `npm ci` passed (four audit advisories).
- Started `npm run dev -- --host 127.0.0.1 --port 3000 --strictPort` for WebKit fixtures, each using separate temporary XDG data/cache/config paths.
- `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py` passed before and after (five claims, five finishes, nine calls).
- `xvfb-run -a /usr/bin/python3 scripts/check-ci-automation.py` passed before and after (12 calls, same ordered repository, action and context after excluding generated automation/run IDs).
- `xvfb-run -a /usr/bin/python3 scripts/check-saved-prompts.py` passed before and after (14 ordered shell calls with matching context, two identical agent calls, same selection count). Baseline emitted a native heap diagnostic on teardown after reporting success and exited 0; the post-edit run exited 0 without that diagnostic.
- `node scripts/check-commit-events.mjs` passed before and after.
- `xvfb-run -a /usr/bin/python3 scripts/check-handoffs.py --benchmark` passed on both versions (the baseline was replayed by reversing the scoped patch after the required fixtures, then reapplying it for the checkpoint run). Idle, external burst and app publication counts matched, including five claims, ten forks and 15 finishes per burst.
- `npm run build` passed post-edit (dropdown/style checks, TypeScript and Vite). Existing dynamic import and large chunk warnings remain.
- `git diff --check` passed; scoped patch reverse-apply check passed.

The fixture server was stopped after verification. Exact output logs are retained in the sibling `cerberus-a1-check-logs/` directory. The WebKit runs emitted environment DRI3 warnings. No Rust code, persisted formats, or native registration changed. No Rust checks were run.

## Next step

Coordinator review and integration of this checkpoint against the reconciled Architect source, then extract candidate selection as the next independently verified A1 checkpoint.


## Coordinator acceptance · 2026-12-28

Accepted CI condition matching as the first A1 checkpoint. Applied the scoped
source patch to the main working tree and compared the result with the reviewed
worktree. The pending Architect edits are part of the recorded source base.
The independent review reports matching predicates and passing build and
fixtures. The baseline WebKit teardown diagnostic remains recorded for F3.

The accepted checkpoint is the retained A1 worktree with the base patches
listed above and the scoped A1 patch. Continue A1 with pending CI candidate
selection as the next checkpoint. Keep queue mutation, claims, ordering and
dispatch in the scheduler. Compare ordered fixture outcomes before and after.
Mail coordination follows as a separate checkpoint.
