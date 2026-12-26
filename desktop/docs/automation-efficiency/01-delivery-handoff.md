# Batch 1 implementation handoff — native delivery

Implementation commit `e5af51fecce76b70b1ca62a206c8be28f720c675` on
`automation/batch-1-native-delivery`, based on `954ddf6`.
The implementation and this handoff are in an isolated worktree at
`/home/eh930/project/apps/cerberus-batch1`. The original checkout and
production workflow definitions were not changed.

## Owners and contracts

- `native_delivery.rs` resolves retained approvals and completed Review
  evidence, validates project, exact source/reviewed/delivery SHA, destination,
  remote URL, target lookup and ancestry, and performs non-force exact-ref
  publication. It supports configured tracking, verified same-name
  publication, ordinary revision integration, CI branch correction, staged
  architecture children, and schema-1 release preparation authorization.
  Ambiguous CI tag/release policy stays on the conditional agent fallback.
- `git/mod.rs` serializes mutations by common Git directory. The repository
  activity gate waits for a relevant checkout change and the existing awake
  guard coordinates automatic branch synchronization. The merge policy uses
  the existing automation worktree owner and correction branch configuration.
  A new merge SHA goes through ordinary commit intake for Review.
- `handoffs.rs` preserves original Review provenance when staging architecture
  work, records the original emission ID for tied claims, and emits native
  continuations once. Existing handoff flags and retention are retained.
  Receipts under the app's `delivery-receipts/<project>/<route>` directory
  store a schema-1 resolved input and versioned result, persist intent before
  push, and reconcile interrupted pushes through the exact remote ref.
  Receipt and outgoing identity are scoped to the original approval emission.
- The scheduler, editor, workflow definition validator and native exported
  schema support `kind: "git"`, `gitAction: "deliver"`, and optional
  `deliveryMerge: true`. Native delivery uses workflow schema version 4.
  The same handoff picker is used for manual runs, and normal run logs and
  retries persist the original definition and claim. The graph displays a
  Delivery action, route-specific fallback edges, and the optional commit
  edge. Log context optionally records actual emitted handoff IDs and
  produced commit SHAs to preserve relationships when a native receipt is
  resumed. Previous workflow versions and log entries remain readable.
- `recoverNativeDeliveryRuns` identifies interrupted native runs at startup
  and uses the existing blocked-run/retry machinery to reconcile receipts.
  It does not request a model session.

## Migration

Use [the schema-4 example](../automation-prompts/native-delivery.example.json)
and the existing validate/apply transaction. Preserve each rule's scope,
enabled state, priority, condition sets, flags and account settings. The
example rules are disabled and contain placeholder catalogue IDs and revision.
Route original agent Publish and Integrate prompts through
`delivery-fallback`, requiring `nativePublish` and `nativeIntegrate`,
respectively. Configure `release-ready` for the native delivery rules that
can receive release approvals. The existing release publisher and its
required flags still apply.

Update Review using the versioned JSON contract in
[review.md](../automation-prompts/review.md). Ordinary legacy handoffs without
a reviewRun can be resolved from the original emission and its completed
Review log. Retained staged and forwarded release approvals require their
original provenance. Missing or inconsistent evidence blocks visibly. No
default branch inference or force-push is used.

Drain or explicitly resolve incompatible pending work before changing the
workflow definitions. In particular, enable native merge only where the
existing ordinary Review watches correction branches. The native action
retains an isolated reconciliation candidate and never publishes its fresh
SHA until Review approves it. Preserve receipts when restoring earlier
workflow definitions.

## Validation

- `cargo check` passed. Existing unused import/function and future
  incompatibility warnings remain.
- `cargo test -- --test-threads=1` passed: 276 library tests, 6 ignored,
  4 integration tests, and doc/bin targets. One parallel run encountered an
  unrelated intermittent Codex fixture executable-busy error; the complete
  sequential run passed. Native delivery has 15 regression tests covering
  exact fast-forward, already-delivered interrupted receipt, absent branch,
  wrong destination/URL, local-only and stale approvals, dirty checkout,
  merge candidate, conflicts, hook rejection, concurrent target updates,
  unrelated repository concurrency, tied legacy claims, architecture child,
  release continuation, revision integration and fake CI provenance.
- `npm run build` passed (including dropdown and stylesheet checks).
- `node scripts/check-automation-config.mjs` and
  `node scripts/check-run-relationships.mjs` passed, including version-4
  validation and native graph/receipt relationship coverage.
- `python3 scripts/check-release-provenance.py` passed (5 tests) and
  `python3 scripts/check-release-publisher.py` passed (13 tests). All remote
  effects were in disposable local bare repositories.
- `scripts/check-native-delivery-ui.py` passed in WebKitGTK at 100%, 140%,
  and 150% zoom against the isolated production build. A temporary static
  HTTP server was stopped after the checks.
- `cargo fmt --check` ran and reported pre-existing repository-wide
  formatting differences (starting in unchanged `agent_edits.rs`).
  The new native module and tests were formatted, and `git diff --check`
  passed. No unrelated formatting sweep was performed.
- The older Vite-dependent `check-branch-sync.py`, `check-handoffs.py`,
  `check-saved-prompts.py`, `check-automation-actions.py` and
  `check-ci-automation.py` fixtures could not validate this isolated
  checkout while the user's original Tauri dev session owned port 3000.
  That server was preserved. The native fixtures, configuration and
  relationship checks, and focused WebKit fixture above were run instead.

## Remaining rollout and risks

Review the schema-4 diff and configure the fallback subscriptions and
merge policy before activating the new chain. The new receipt directory
is deliberately durable across workflow rollback and does not yet have a
separate pruning policy. Handoff payloads still follow the existing
retention policy. Provider-specific CI verification uses the existing
GitHub/Azure CI owners and routes unfamiliar or ambiguous ref policies to
agent fallback. The validation used local remotes and fake CI evidence,
and did not execute a hosted production push or paid model invocation.
Measure the ordinary one-model-call path after Batch 2a selective
architecture routing is integrated and definitions are safely migrated.
