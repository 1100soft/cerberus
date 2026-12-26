# Batch 3 — deterministic recovery and bounded correction

Suggested agent: GPT-6.2 Sol Medium. Recovery involves durable state, uncertain
side effects, account routing and automation self-modification.

## Owners and deliverables

Trace savedPrompts.ts, automationCheckpointRecovery.ts, automationRuns.ts,
automationLogs.ts, automationMaintenance.ts, automationDisposition.ts,
automationHostedPolling.ts, automationCommitIntake.ts, automationAccounts.ts,
cerberusAgent.ts, automationCorrectionResponse.ts, automationHistoryRequests.ts,
native automation_logs.rs and automation_history_cli.rs. Read existing correction
approval and workflow apply contracts.

1. Define typed failure categories at the operation boundary, retaining raw
   diagnostics privately in logs. Cover interruption, busy, transient network,
   unavailable credential store, revoked/missing auth, usage limit, provider
   outage, invalid structured response, stale immutable context, uncertain
   side effect, application defect and actionable configuration failure.
   Unknown remains unknown; avoid classifying arbitrary agent prose as proof.
2. Queue busy work and resume exact saved interrupted sessions where supported.
   Use account-scoped deferred retries for transient failures and quota/auth
   recovery, exponential backoff with jitter and persisted next eligibility.
   Reconcile after startup/wake. Preserve requested work, original handoff and
   current enabled state; manual override uses same safety checks.
3. Implement evidence-based supersession: verify exact immutable input,
   intended effect, delivery receipt or newer equivalent completion. A later
   unrelated success or changed local tip is insufficient. For uncertain
   external writes, inspect receipt/remote state before retry. Keep unresolved
   entries actionable; record disposition and reason when closing them.
4. Coalesce recurring failures by category, automation ID, definition revision,
   account and actionable root-cause evidence. Keep distinct run contexts.
   Invoke app Correct failed automation only for cases requiring reasoning.
   Apply a compatible configuration correction once through existing
   revision-aware definition store and approval policy; re-evaluate related
   runs independently. Stop when a failure is outside configuration scope,
   without rewriting prompts to conceal it. Respect user-configured approval
   and permit successive evidence-driven corrections.
5. Use provider-supported structured response/tool output where available.
   Validate narrow schema and declared outputs centrally, allow bounded format
   repair when necessary; prevent a correction failure from recursively
   diagnosing itself with no new evidence. Report a short diagnosis with
   disposition, optional minimal configuration patch and recovery reference.
   Preserve compatibility with existing full action replacement protocol.
6. Make CI monitoring deduplicate workflow/run/attempt/head tuple, disregard
   canceled/non-actionable or superseded failures only after verification.
   Retry known infrastructure failure when authorized; send source failures
   to CI fix. Distinguish credential outage from failed CI.
7. Log recovery state consistently in normal UI/API/CLI, keep errors
   acknowledged independently of active runs. Never auto-disable automation.

## Acceptance fixtures

Restart mid-turn, busy repo, concurrent contexts, account/provider mismatch,
transient auth store, revoked credentials, limit reset, repeated failure from
one revision, uncertain push/IMAP write, stale or unrelated handoff, duplicate
CI event, malformed structured response, correction approval rejection,
config revision conflict, self-correction failure. Measure zero model calls for
deterministic cases and one diagnosis for a confirmed common defect.

Run npm run build and check-conversation-recovery.mjs,
check-automation-maintenance.mjs, check-automation-config.mjs,
check-saved-prompts.py, check-automation-actions.py, check-ci-automation.py,
check-ci-access-notice.mjs, check-handoffs.py; Rust checks for native changes.
Add focused fake-clock/restart and receipt tests.
