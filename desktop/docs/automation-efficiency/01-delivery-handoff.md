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

## Coordinator review follow-up

Follow-up implementation commit
`fbaad833d971efbc04185466d3b6ca5027db5e95`, in the same implementation
branch and isolated worktree.

### Resolved findings

- Delivery requires the conditional `(delivery-fallback)` output. Selecting
  Delivery supplies it in the editor. Validation rejects missing/invalid
  outputs in workflow proposals, including unchanged incomplete legacy
  definitions. Existing saved definitions are preserved, remain enabled,
  and show a repair message; manual and scheduled dispatch are refused
  until repaired. The native workflow mirror reports repair warnings and
  the native execution owner independently validates outputs before effects.
  Release-capable migration rules require scoped release-ready subscribers
  with both required flags, enabled when the producer is enabled.
- There is a durable producer gate before background selection, manual
  claiming, and native execution. A candidate is eligible only when its
  completed producer checkpoint records that emission. Forwarded Review,
  architecture and release dependencies must also be completed. Slow or
  interrupted checkpoints leave handoffs pending/retained. Failed and
  missing producers cannot authorize effects. Protected handoff wakeups
  follow the completed log checkpoint, and background scans use the same
  gate. The previous five-second native polling loop was removed.
- Native fallback and release-ready dispatch additionally verify the
  durable approval-scoped native receipt and completed producing log.
  Release-ready carries additive schema-1 receipt provenance while
  retaining the original plan and flags. An integration fallback that
  emits a legacy publish continuation is accepted only with its verified
  retained fallback receipt and original Review provenance. Receipt
  identity remains stable through restart, retry and workflow rollback.
- The [workflow example](../automation-prompts/native-delivery.example.json)
  includes disabled route-filtered fallback and release subscriber rows,
  with explicit placeholders for the original live IDs and full prompt/script
  bodies. [Publish](../automation-prompts/publish.md) and
  [Integrate](../automation-prompts/integrate.md) now consume the original
  approval and native context, verify a retained merge candidate before
  using it, preserve previously attempted reconciliation, and require fresh
  Review of a new candidate SHA. Review documents the versioned and
  staged/legacy approval adapter. Production prompts were not changed.
- Common-directory locking supports nested synchronous mutations on the
  same blocking thread and linked worktrees. Other threads still serialize
  on the common repository lock. Older generic Git IPC actions share the
  checkout activity wait and awake guard. Waiting happens off the UI thread.
  A deferred receipt retention strategy is documented in
  [automation-config.md](../automation-config.md). No receipt pruning was
  introduced.

### Checks

- `cargo check` passed. `cargo test -- --test-threads=1` passed with 283
  library tests, 6 ignored, and 4 integration tests. All 18 focused native
  delivery tests passed. Additional fixtures covered a running producer,
  failed/interrupted checkpoint, missing fallback, native continuation
  receipt verification, and release forwarding through a verified
  integration fallback. Linked-worktree nested locking, project-scoped
  waiting and native workflow warnings were exercised.
- `npm run build`, `node scripts/check-automation-config.mjs`, and
  `node scripts/check-run-relationships.mjs` passed. The schema-4 migration
  example parsed with substituted project IDs, invalid fallback and
  release-subscription imports were rejected, and legacy definitions
  remained available for repair.
- `scripts/check-native-delivery-dispatch.py` passed against actual scheduler
  code bundled for an isolated WebKit browser with mocked provider/native
  execution. Covered ordinary and staged architecture-child Review,
  producer checkpoint held beyond the original five-second timeout,
  interrupted/failed producer, manual deferral, legacy approval, fallback,
  retry and release-ready. Seven native calls and nine total mocked model
  calls occurred across all scenarios; ordinary success used one Review
  model call and no additional delivery agent.
- `scripts/check-native-delivery-ui.py` passed against the isolated
  production build at 100%, 140% and 150% zoom, including mandatory output
  creation, removal blocking Save, and editor repair. The temporary static
  server was stopped. Both new fixtures are registered in the WebKit CI
  suite.
- Release provenance (5 tests) and release publisher (13 tests) passed.
  `cargo fmt --check` still reports unchanged repository-wide formatting
  differences, beginning with `agent_edits.rs`; the new native module,
  tests and updated formatted owners pass their targeted formatting checks.
  `git diff --check` passed.

### Integration gate remains open

The five original Vite-dependent fixtures remain **unverified on this
implementation worktree**: check-branch-sync.py, check-handoffs.py,
check-saved-prompts.py, check-automation-actions.py, and check-ci-automation.py.
Port 3000 is owned by node PID 1127096, whose working directory is the original
`cerberus/desktop` checkout and whose ancestor is the existing
`npm run tauri dev` session. Desktop AGENTS.md forbids running a separate
standalone Vite server alongside that session. The original server was
preserved, and no fixture was pointed at its unrelated source.

The shared WebKit harness and the standalone legacy fixtures now honor
`CERBERUS_FIXTURE_URL`, defaulting to the unchanged
`http://127.0.0.1:3000`. When an authorized isolated Vite origin for this
worktree is available, run the five fixtures sequentially with that explicit
origin and record results before final integration or live migration. For
example, from the implementation desktop directory:

```bash
for fixture in check-branch-sync.py check-handoffs.py check-saved-prompts.py check-automation-actions.py check-ci-automation.py; do
  CERBERUS_FIXTURE_URL=http://127.0.0.1:3000 xvfb-run --auto-servernum /usr/bin/python3 "scripts/$fixture" || exit 1
done
```

Use the example origin only once it serves the implementation worktree.
Do not terminate the original session or activate the migration solely on
the strength of the focused fixtures. Review the final live proposal for
scope, enabled state, priority ties and removal of direct original
Publish/Integrate agent subscriptions. No production workflow, hosted
remote, or live app session was modified during this follow-up.
