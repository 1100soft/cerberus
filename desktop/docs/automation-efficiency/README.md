# Automation efficiency implementation programme

Accepted direction, 2026-12-26. These briefs are implementation assignments for
Cerberus agents. They describe proposed changes, not completed functionality.
The [repository-wide refactoring programme](../refactoring/README.md) records
the F1 baseline and the wider ownership sequence around this implementation work.

## Objective

Make an approved ordinary fast-forward commit requiring no architecture change
complete with one model invocation. Divergence, revisions, release preparation
and material architecture work retain the additional necessary judgment.
Keep substantive review, correction, and project architectural judgment. Move
repeatable Git, routing, recovery, and reporting decisions to existing application
owners. Preserve project and app automation configurability.

The audit of retained logs for December 12–25 found 84 Review runs (3 errors),
71 Architect (18), 32 Architect review (4), 26 Publish (4), 26 Integrate (3),
18 Revise (2), 44 Correct failed automation (5), 81 Autosave (5), and 67 Commit
reminder (0). Deleted logs are excluded. These are run counts, not billed usage.
Review, Publish, Integrate and Revise prompts total about 63,000 characters.

## Assignments and sequence

| Batch | Assignment | Suggested model and effort | Dependencies |
|---|---|---|---|
| [1](01-delivery.md) | Native delivery | GPT-6.2 Sol, Medium | None |
| [2a](02a-selective-architecture.md) | Selective maintenance and Review verdict | GPT-6.2 Sol, Medium | Batch 1 delivery contract |
| [2b](02-architect.md) | Shared Architect session | GPT-6.2 Sol, Medium | Batch 2a and Batch 3 recovery |
| [3](03-recovery.md) | Failure classification, recovery and correction | GPT-6.2 Sol, Medium | Batch 1 result contract |
| [4](04-contracts.md) | Compact prompts, outputs and operational reporting | GPT-6 Luna, Extra High | Batches 1–3 |
| [5](05-email.md) | Email routing, idempotency and cost | GPT-6.2 Sol, Medium for native security and replay; GPT-6 Luna, Extra High for prompt/UI work | Batch 3 recovery contract; Batch 4 output conventions |

Integration sequence: 1 → 2a → 3 → 2b → 4 → 5. Batch 3 discovery and
failure fixtures can begin once Batch 1's receipt contract is settled.
Independent discovery and fixture work can proceed in parallel. Batches 1–3
share the scheduler, definition schema and recovery boundary. The coordinator
owns changes to those shared contracts and assigns one writer per integration
step; rebase dependent work onto each accepted checkpoint. Extract tightly
scoped common owners where needed, with caller migration, rather than rewriting
the scheduler wholesale. Avoid simultaneous edits to shared files or live config.

An independent [maintenance assignment](00-maintenance.md) can begin now, with
scheduler changes integrated at a coordinated checkpoint. It is not on the
critical path for agent call savings.
Batch 5 mailbox-local work can start early. Grok 4.7 is a candidate for independent
design review and prompt critique; validate actual coding/tool reliability on a
small fixture before assigning it a stateful Git or security implementation.
Model choices assume the user's stated capability ordering and available accounts.
Do not pin speculative model IDs or infer entitlement from a model catalog.

## Current checkpoint

Batch 1 follow-up delivered at 04899e7 and accepted as the development base
for Batch 2a. See the [coordinator review and integration gate](01-delivery-review.md).
Batch 1 is now integrated into wip and native Publish/Integrate are active,
with agent fallback on divergence. Observe real runs during subsequent development.
See rollout notes for validation results, including the intermittent saved-prompts fixture failure followed by a complete pass.
Batch 2a selective maintenance is now active, see the [implementation and
coordinator acceptance](02a-implementation.md). Continue with Batch 3 while
sampling real Review verdicts, architecture bypasses and native delivery receipts.
Batch 3 follow-up is accepted and integrated at dd69941. See the [coordinator
review and integration](03-recovery-review.md). Recovery is active through
the runtime; existing enabled states and optional CI startup rerun are preserved.
The first real native delivery succeeded for 9200fa5.
Batch 2b is now integrated at 9f2b40a; see [implementation and coordinator
acceptance](02b-implementation.md). The shared Architect coordinator is active.
Continue with Batch 4, addressing observed missing Review verdicts first.
Batch 4 implementation is committed as `257c5c3` on an isolated branch from the
latest wip; see the [implementation and validation handoff](04-implementation.md).
Its live configuration migration and rollout measurement remain with the coordinator.

## Common assignment instructions

Read desktop/AGENTS.md and desktop/docs/{architecture,stability,modularization,
automation-topology,automation-topology-handoff,agent-operations,saved-prompts,
automation-config,handoffs}.md (paths relative to repository root). Also read
the relevant feature docs and existing prompt templates.

- Work on isolated branches/worktrees from the assigned base. Do not alter the
  user's checkout or live workflow configuration during implementation.
- Identify existing owners and all callers, then migrate shared behavior in
  the same batch. Keep the scheduler facade, definition store, CLI/file
  interfaces, editor and graph consistent. Do not create a second workflow engine.
- Use explicit, versioned contracts and preserve legacy definitions and pending
  runs. Flag contract changes and migration behavior to the coordinator before
  implementing them. Preserve manual runs, multi-project scopes, future projects,
  priority ties, handoff flags/conditions, retention, and per-account permissions.
- Test using local disposable repositories, bare remotes, fake providers and
  mailbox fixtures. No live pushes, emails, paid model invocations, or modifications
  to production workflows as validation. Never disable an automation on failure.
- Record the changed owners, actual checks run and results, remaining risks,
  migration notes and commit SHA in the implementation handoff. Each batch must
  build independently before integration. Follow repository formatting and
  validation rules (including Rust fmt/check/test for Rust changes, npm run build,
  relevant scripts in desktop/scripts, WebKit checks for affected interaction UI).
- Commit coherent batch changes; coordinate integration with the coordinator.

## Release and evaluation

Use versioned examples and the existing workflow validate/apply mechanism.
Coordinator reviews migration diffs, preserves user customizations and enabled
states, and stages changes via revision-aware definition transactions. Running
work retains its original snapshots; drain or explicitly resolve incompatible
pending work before switching a chain. Rollback must restore previous definitions
without replaying completed delivery or mail operations. Audit live definitions
again at rollout; prompt templates and local-storage projections can be older.

Measure provider invocations per approved commit, Review architecture verdict
distribution and sampled false-negative/false-positive decisions, Architect runs with no edits,
duplicate review/delivery, resumptions vs fresh retries, failures by category,
prompt/response bytes, available provider usage, and wall time. Compare equivalent
workload windows; do not count log size as billable tokens. Acceptance includes
one model call on the safe ordinary path, zero model calls for mechanically
recoverable failures, no loss of authorized work, and no duplicate side effects.

Batch 4 compact Review contracts and reporting are now active at 6c08260.
See [implementation and rollout](04-implementation.md) for measured configured
prompt sizes and validation. Continue with Batch 5 and monitor the actual
Review verdict completeness and invocation counts.

Batch 5 implementation is available on the isolated
`automation/batch-5-email` branch at `668cce4`. See the
[implementation and integration handoff](05-implementation.md) for the
configured route inventory, schema version 5, local validation and pending
provider/UI acceptance. Live workflow migration remains pending coordinator
review.

The [Batch 5 coordinator follow-up](05-followup.md) addresses the native
recipient/replay defects, role access and screened Expense routing. The
[Expense migration proposal](05-expense-migration.md) preserves the current
accounting workflow and describes scoped queue preparation and activation.

Batch 5 is integrated at 05fa876. See [coordinator acceptance and live rollout](05-email-review.md).
Schema-5 mail roles and the screened Expense route are active. Observe actual
mail receipt outcomes and model usage. The independent routine maintenance
assignment remains available separately.
