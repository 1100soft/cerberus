# Automation delivery architecture

## Accepted decisions

### Require durable producer evidence before dispatch

Handoff files can become visible before a run finishes. For Delivery inputs,
`delivery-fallback` and `release-ready` consumers, and architecture roles on
approval handoffs, eligibility requires a completed producer log that records
the exact output name and emission ID. `handoffs.rs` owns queue and claim
identity. `native_delivery.rs` resolves retained claims to the original
emission and verifies producer evidence, including completion of the upstream
approval runs identified by the payload. The native Delivery action rechecks
readiness under the repository lock before any delivery effect.

`savedPrompts.ts` checks readiness before scheduled claims and again before
execution, including manual and retained retry runs. Producers wake these
consumers after persisting a successful final checkpoint. An active producer
defers dispatch. Missing or failed completion blocks dispatch with a reason.
In either case the handoff stays available, and the scheduler starts neither
the consumer nor an automatic corrector for the readiness failure.

Native continuations additionally require a completed native Git producer and
a matching durable receipt scoped to the project, original route and approval
emission. Fallback evidence binds the original approval and route. Release
evidence binds the verified development SHA and unchanged release plan. A
Publish continuation forwarded by an Integrate fallback agent must trace back
to the original integration approval through the verified fallback receipt.
The existing agent release path continues to use completed producer evidence.

### Require a fallback and validate release coverage

Delivery definitions require the exact conditional `(delivery-fallback)` output
so native delivery can route an approval that needs agent reconciliation. The
editor supplies it when Delivery is selected. Definition validation and native
execution enforce the output contract. Incomplete older definitions keep their
saved enabled state and require repair before execution. Workflow proposal
validation and the native workflow export diagnostics check that any rule with
`(release-ready)` has project coverage from consumers requiring both `release`
and `releaseReady`. Enabled Delivery rules require enabled consumers, and live
project scope requires a consumer that includes future projects. See the
[configuration guide](../desktop/docs/automation-config.md#native-delivery-schema-version-4)
for the schema and migration instructions.

### Coordinate automated Git mutations with checkout changes

Native Delivery and legacy Git actions enter the project activity gate on a
blocking worker before taking the awake guard and mutating the repository.
`repository_activity.rs` coordinates checkout changes per project so unrelated
projects can proceed independently. `GitService` serializes mutations across
linked checkouts by common Git directory. A composed synchronous mutation can
re-enter only the lock it already holds on the same thread, allowing it to reuse
the legacy mutation path from a linked checkout without deadlocking.

## Verification requirements

- Use the [scheduler dispatch fixture](../desktop/scripts/check-native-delivery-dispatch.py)
  to verify that a delayed, interrupted or failed producer leaves the approval
  available without dispatch, that a manual claim is released on deferral,
  and that staged approvals, fallback, retries and release continuations take
  their intended routes without duplicate agent calls.
- Use the [native delivery tests](../desktop/src-tauri/src/native_delivery/tests.rs)
  to verify exact approval and receipt matching, denial before any Git effect
  when evidence or the fallback output is missing, and continuation through a
  verified Integrate fallback. Keep the [workflow configuration fixture](../desktop/scripts/check-automation-config.mjs)
  covering required fallback and release consumer scope.
- Keep the [repository activity](../desktop/src-tauri/src/repository_activity.rs)
  and [Git service](../desktop/src-tauri/src/git/mod.rs) tests covering checkout
  waits, unrelated project progress and nested linked-checkout mutation.

## Deferred work

Receipt pruning remains deferred. Preserve receipts while any related replay
or continuation can still run and preserve the existing replay safeguards
across workflow rollback. The [configuration guide](../desktop/docs/automation-config.md#native-delivery-schema-version-4)
records the conditions a future pruning policy must satisfy.
