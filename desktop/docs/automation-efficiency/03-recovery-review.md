# Batch 3 coordinator review — provider recovery follow-up

Reviewed 2026-12-26. Implementation 32a2088 and handoff 4f1057d are on
automation/batch-3-recovery in the cerberus-batch3 sibling worktree, based on
9200fa5. The worktree is clean and full diff passes git diff --check. Grok's
review correctly identifies incomplete provider coverage. Accept the core
recovery design and retain the implementation checkpoint; finish the following
work before integration and live activation. There is no need to redesign
the recovery state machine.

## Live results from Batches 1–2a

The retained logs show the first successful native Publish on December 26 at
13:06 Oslo time for Cerberus, verified tip 9200fa5. Review run
bcc97f30-64a2-42c0-b14f-91abbb570f0a emitted a schema-1 approved verdict
with architecture needed (durable changes to workflow contracts).
Architect run a0b6ad62-072b-4792-8c12-abf50cbad6c6 recorded
architectureNoChange and forwarded the same approved implementation.
Native Publish completed with disposition delivered. The current local wip
tracks origin/wip at this commit. This is two model invocations, followed by
native delivery; the selective bypass is correctly not used for this change.
No direct ordinary none-path sample has yet been observed in live logs.
This validates a real end-to-end delivery without a Publish model call.
Do not manufacture test commits or remote effects for measurement.

## Follow-up assignment

Suggested model: GPT-6.2 Sol Medium. Continue on the existing Batch 3 branch
and isolated worktree. The user's primary Review and Architect-review provider
is Copilot, so its support is essential to achieving the programme's cost
objective. Preserve typed boundaries and conservative uncertain-effect handling.

1. Extend operation error reporting from the actual provider owners:
   native copilot.rs, prompt_delivery.rs, agents.rs, subscription_run.rs,
   run_new_agent_conversation in lib.rs, and the frontend agentChats.ts/API
   path. Inspect native structured errors, CLI JSON events and provider
   protocols for actual supported codes. Map known auth, credential store,
   quota/rate limit, network, provider outage, invalid request and cancellation
   at the source. Preserve original diagnostics with existing redaction.
   Keep unknown codes and arbitrary prose unknown; do not classify an
   assistant message as a provider failure. A stable native preflight error
   can be adapted at its owner. If a provider lacks reliable codes, document
   the capability limit and cover known native preflight operations rather
   than guessing from arbitrary output.
2. Use one transport-compatible typed operation failure envelope (category,
   diagnostic, phase/effect evidence, optional retry-after and session
   reference). Existing clients can still show the ordinary error message.
   runExternalAutomation currently catches/rethrows an untyped error and
   externalEventPatch does not retain operationFailure. Propagate typed
   failures through both returned errors and event paths, persist them in
   exact conversation/run context, and ensure retry classification reuses
   the existing recoveryFor. Keep interactive agent UI and identity status
   compatible. Fix the selected-but-unavailable Copilot preflight in
   savedPrompts.ts to distinguish authentication, credential-store and
   unsupported config with verified identity metadata.
3. Separate a verified pre-turn refusal from an accepted or uncertain turn.
   For no-session quota/auth/network failures, allow fresh execution of the
   original immutable input only when the provider/native owner establishes
   no turn or side effect could have started (e.g. failed local credential
   preflight). A failure after turn acceptance requires the original
   supported resume session and compatible permissions, or effect-specific
   reconciliation. No blind fresh replay of an edit/mail/send/push action.
   Preserve account assignment, handle provider retry-after/reset if actually
   supplied, and keep known provider problems out of Correct even when they
   require user action. Do not make an unavailable credential appear connected.
4. Deferred retries currently rely on retryingRuns/recoveringBlocked
   process-local leases; automatic interruption uses claim_automation_resume.
   Extend the native persistence owner with a durable attempt reservation
   keyed by original run plus immutable attempt identity and successor,
   supporting multiple spaced attempts and crash recovery. A one-time
   permanent claim would break future backoff retries. Persist the reservation
   before dispatch, reconcile an interrupted reservation against the successor
   and known effects, release only with verified evidence. Reuse existing
   checkpoints and account-scoped eligibility. Test concurrent callers and
   restart between reservation, start and successor completion.
5. Fill concrete acceptance gaps: restart mid-turn with exact session,
   revoked credentials and reset, selected provider disconnected, pre-turn
   limit versus post-acceptance unknown, stale retained handoff, concurrent
   config revision change during correction, and uncertain IMAP write.
   For mail, verify the uncertainty is retained and no automatic mutation
   occurs; full mailbox replay receipts remain Batch 5. Use fake time and
   mocked provider/native responses, no paid model calls. Test Copilot,
   Cursor, Claude and Codex each on reliably typed/coherent preflight cases;
   cover provider-specific unsupported codes remaining unknown.
6. Preserve existing CI design: opt-in GitHub startup-only rerun, exact
   durable run receipt, and Azure source-failure handling. Azure automatic
   infrastructure rerun is not required for this follow-up without equivalent
   backend authorization and evidence. Verify release/native delivery
   regressions and do not edit live config. Record actual checks and remaining
   provider-specific limitations; commit the follow-up.

## Coordinator verification

Independently reran check-automation-recovery.mjs,
check-conversation-recovery.mjs, check-automation-maintenance.mjs,
check-automation-config.mjs, check-ci-access-notice.mjs and
check-native-delivery-dispatch.py against 4f1057d. All passed. Temporary
dependency symlink and isolated fixture server were removed. The agent's
handoff reports successful native check/test (287 library tests passed,
6 ignored, 4 integration) and production build, along with WebKit tests and
intermittent fixture timing issues. Coordinator did not rerun Rust or the
complete WebKit suite in this pass.

Batch 2b may conduct design and provider capability research now. Land its
implementation on the accepted recovery follow-up, because its shared
turn queue needs a reliable recovery and reservation contract. After the
follow-up, integrate into wip, verify the active build and observe real
recoveries. No live workflow changes are needed to turn on the core recovery;
leave CI startup rerun opt-in unchanged unless the user chooses it.

## Follow-up acceptance and integration

Accepted follow-up implementation e3830e3 and validation handoff dd69941.
Source review confirmed the shared native OperationFailure envelope,
effect-phase and session evidence, typed external provider API and event
paths, and native per-attempt reservation with OS locking, predetermined
successor identity and durable dispatch checkpoint. Unknown provider codes
remain conservative, and existing cancellation/permission rules survive.
The remaining provider protocol limitations and mailbox effect receipts are
documented boundaries for subsequent work.

Coordinator independently reran check-automation-recovery.mjs,
check-conversation-recovery.mjs, check-automation-maintenance.mjs,
check-automation-config.mjs, check-ci-access-notice.mjs and
check-native-delivery-dispatch.py on the follow-up checkout; all passed.
The branch remained clean and its diff passed whitespace validation. On the
integrated source, npm run build (including type and style checks),
automation_logs::tests::retry_reservation_survives_restart_and_serializes_successors,
and check-automation-actions.py passed, with the latter exercising provider
phase, original account, reset timing, exact restart session, stale handoff,
uncertain mailbox and revision conflict. The first integrated WebKit attempt
found port 3000 closed; rerun passed using the ordinary Tauri dev server.
The full Rust suite and other WebKit results remain the implementation
agent's reported results.

Fast-forwarded wip from 9200fa5 to dd69941. The live configuration remained
schema 4 with native Publish/Integrate, selective Review and existing
enabled states intact. Correct failed automation was already disabled at
integration; it was left disabled. CI startup rerun defaults to off and
was left at the user's existing setting. The development app was closed at
integration and was launched through its normal Tauri dev command for
observation. No production retry, email, CI rerun or manual push was
deliberately initiated. The new deterministic recovery applies through
ordinary runtime operation, independently of the optional Correct agent.

Batch 2b can now use this accepted recovery base. Measure actual provider
failures, recovery disposition, reservation lineage, successor and model
diagnosis frequency in normal operation.
