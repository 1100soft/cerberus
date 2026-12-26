# Batch 1 — native publication and integration

Suggested agent: GPT-6.2 Sol Medium. This is a high-risk Git authorization,
concurrency and recovery task.

## Owners and deliverables

Trace desktop/src/lib/{savedPrompts,automationTypes,automationDefinition,
automationOutput,architectureWorkflow,automationCommitIntake}.ts and native
handoffs.rs, git/mod.rs, branch_sync.rs, automation_worktrees.rs,
architecture_commit.rs, automation_logs.rs. Inspect the existing Git action
editor, API, definition schema and graph. Existing generic push/pull actions
do not establish an exact approved delivery contract.

1. Define a versioned delivery input and result. Reuse current verified
   architecture/Review approval provenance and release plan. Bind project,
   source branch, reviewed SHA, optional approved architecture child,
   remote identity/URL, full destination ref, observed target tip, approval
   run, authorization type and release continuation. Resolve and revalidate
   in native code, independent of free-text agent claims. Specify legacy
   payload adapter and reject unknown/conflicting authorization visibly.
2. Expose safe delivery as a configurable native automation action using the
   same editor, dispatch, logs, outputs, manual inputs and CLI/file definition
   path. Supply templates replacing common Publish/Integrate model calls.
   Keep explicit integration policy (including CI correction provenance,
   branch creation and release plan). No destination inferred from default
   branch or mutable current checkout.
3. Refresh exact destination; check object reachability, target authorization,
   already-delivered state, and ancestry. Perform explicit non-force refspec
   push, preserve hooks, verify resulting remote ref. Authorize new remote
   branch only under verified workflow policy. Handle target movement
   without overwriting it; use repository/target serialization and recheck
   relevant state after waiting.
4. For divergence, use isolated worktree and native merge only if policy
   permits. A clean merge creates an unreviewed SHA: validate the candidate,
   record provenance and send it to Review before publishing. Conflicts or
   uncertain policy produce structured agent fallback with exact context.
   No repeated tentative commits, forced pushes or arbitrary rebases.
5. Journal effects and release continuation receipts so interruption after
   push but before logging can reconcile by checking remote state. Preserve
   release-ready emission only after verified authorized delivery, including
   already-published SHA with pending release. Preserve original approved
   plan, required flags and correlation; avoid duplicate handoffs.
6. Reuse worktree and branch cleanup ownership; never delete user changes.
   Wait for relevant active operations rather than report busy as failure.

## Acceptance fixtures

Local bare remotes: ordinary fast-forward, authorized absent remote branch,
already applied, wrong remote/ref, stale approval, advanced target, clean
divergence, conflicts, rejected hook, concurrent target changes, remote push
success with interrupted receipt, release and CI correction cases, architecture
child, local-only approval, legacy handoff, dirty primary checkout and unrelated
project's concurrent delivery. Only intended refs may move. Graph must show
native delivery and fallback edges and all paths must log/retry normally.

Run cargo fmt --check, cargo check/test and npm run build; relevant
check-branch-sync.py, check-handoffs.py, check-saved-prompts.py,
check-automation-actions.py, check-automation-config.mjs and CI automation
fixtures. Add focused regression fixtures for the new exact delivery contract.
