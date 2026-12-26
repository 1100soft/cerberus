# Batch 3 implementation and validation

Base: `9200fa5` (accepted Batch 2a). Implementation commit:
`32a2088e81e8eecd9d467be1da3e0ffc026e92ee`.

## Recovery ownership and migration

- `automationRecovery.ts` defines version-1 failure and recovery metadata,
  typed operation errors, retry eligibility and account-scoped backoff,
  immutable input identity, CI identity and common-defect grouping.
  Unknown failures retain their original diagnostic without deriving a
  classification from assistant prose.
- `savedPrompts.ts` retains its scheduling and blocked-run leases.
  Preparation checkpoints, startup recovery and periodic reconciliation
  use the exact original input, account and conversation, subject to enabled
  state, retention, and the existing interruption policy. Recovery records
  a successor reference instead of deleting the original error log.
  A later exact, read-only completion with the same account, definition and
  input can close a failed entry. Native delivery reconciles its existing
  receipt and remote state. Uncertain email, shell, and ordinary Git effects
  stay actionable for inspection.
- `automationCheckpointRecovery.ts` recovers interrupted operations and
  preserves the distinction between a completed provider turn and confirmed
  workflow effects. `automation_logs.rs` preserves the additive recovery,
  immutable input and lineage fields. Definition snapshots remain private
  to individual logs. UI log and run views, history requests and the Python
  history CLI read the same dispositions. The enabled setting and independent
  error acknowledgement are preserved.
- The established definition store remains the single owner of correction
  changes. Corrections use the failed definition revision, group known common
  defect evidence by automation/revision/account/category, and retain each
  run context. Existing triage records allow reuse of a prior group diagnosis
  after restart. Compatible read-only related runs are evaluated separately
  after applying one action replacement. Unattended deletion requires
  verified closure; uncertain mail or emitted-handoff effects stay available
  for inspection. Repeated corrected failures with the same evidence remain
  blocked.
- Correction responses accept full action replacements and exact
  single-occurrence action patches. Validation rejects undeclared fields
  and output names, bounds diagnosis and replacement sizes, and allows one
  format-repair request. Subscription Codex corrections without handoffs use
  the app-server response schema; other provider/output combinations use
  the validated response contract. The provider's structured terminal error
  codes distinguish quota, network, authentication and service outages.
  Correction account choices are checked both before and after inference.
- Hosted polling preserves account-scoped retry timing and honours provider
  retry-after delays. CI dispatch uses workflow/run/attempt/head identities,
  handles standalone and combined conditions through the existing scheduler,
  and verifies exact newer successful attempts before disregarding failures.
  The optional `retryCiInfrastructure` editor control authorizes a single
  GitHub first-attempt startup rerun; workflow imports can preserve or
  disable that authorization. Native GitHub operations verify the exact
  run and reserve a durable receipt before the write. A lost acknowledgement
  requires verification of the current attempt; the app does not issue a
  second POST with a new receipt. Requests are logged with a recovery
  disposition independently of the outcome of the new workflow attempt.
  Source failures continue through the configured CI action.
  See [GitHub workflow run API](https://docs.github.com/en/rest/actions/workflow-runs#re-run-a-workflow).

Existing schema versions and legacy log records remain readable. Legacy CI
receipts continue to suppress previously handled attempts, and new receipts
include workflow and head identity. The new CI authorization defaults to off.

## Verification

- `npm run build` passed, including TypeScript and the dropdown/style checks.
- Node fixtures passed: `check-conversation-recovery.mjs`,
  `check-automation-maintenance.mjs`, `check-automation-config.mjs`,
  `check-ci-access-notice.mjs`, and new `check-automation-recovery.mjs`.
  The focused fixture checks fake-clock persistence, account isolation,
  unknown versus typed failure classification, exact immutable identity,
  CI supersession, and correction response validation.
- WebKit fixtures passed: `check-saved-prompts.py`,
  `check-automation-actions.py`, `check-ci-automation.py`, and
  `check-handoffs.py`. The expanded action fixture checks persisted
  deferral and exact input retry after eligibility, disabled-state
  preservation, a common defect producing one diagnosis for two contexts,
  malformed response bounded to two total requests, and rejection of
  correction approval. The CI fixture checks the opted-in startup rerun,
  its recovery log and deduplication, source-failure routing, provider
  outages, rate limits, credentials, and 100/140/150% editor zoom.
- `check-native-delivery-dispatch.py` passed, including the mocked
  interrupted delivery recovery with zero additional model calls.
- `cargo check` and `cargo test` passed (287 library tests, 6 ignored,
  4 integration tests). The native tests cover the additive log round trip,
  atomic CI write reservation, exact CI identity and rejection of
  unrelated completion. An earlier full Rust run intermittently failed
  `provider_paths::tests::codex_version_reuses_a_recent_probe`; rerun passed.
- `cargo fmt --check` still reports pre-existing repository-wide
  formatting differences. New native helpers were formatted; no unrelated
  repository-wide formatting sweep was applied.
- The saved-prompts fixture intermittently timed out at startup before
  passing on rerun. A WebKit subprocess reported a heap error during
  teardown after one successful assertion result. The action fixture
  passed on rerun after an intermittent dismiss-button timing failure.
  CI fixture initially expected the old receipt format and uncovered an
  infrastructure retry path missing composite dispatch. Both were fixed
  and the expanded fixture passed.
- `git diff --check` passed. All verification used the isolated checkout
  and mocked providers or disposable fixtures; no paid model calls,
  live reruns, pushes or emails were made.

## Integration and remaining boundaries

The development branch is `automation/batch-3-recovery` in the separate
`cerberus-batch3` worktree. No live definitions, app configuration, or
the user's working checkout were changed. Coordinator review and integration
into `wip` remain the next step under the programme's integration sequence.

Provider errors that lack reliable structured codes remain unknown. The app
can continue exact saved sessions for supported providers and can defer
known preflight refusals, but intentionally leaves ambiguous writes for
inspection. Mailbox-local effect verification and replay receipts remain
the Batch 5 integration boundary; this batch does not assert that an
interrupted IMAP write succeeded. For CI, only an explicit first-attempt
GitHub startup failure and editor authorization allow the mechanical
rerun. Azure and ambiguous infrastructure failures retain the existing
action path. No live usage/reset timing or billing measurements were made.
Use retained run metadata to evaluate actual automatic recovery,
diagnosis counts and unchanged enabled states during rollout.
