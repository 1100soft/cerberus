# Batch 2 — one Architect per project

Suggested agent: GPT-6.2 Sol Medium. Requires careful session, permission,
worktree, recovery and presentation design.

## Owners and deliverables

Trace ArchitectConversation.tsx, AgentComposer.tsx, CodexHistory.tsx,
agentChats.ts, savedPrompts.ts (sessionGroup/reuseSession), architectureWorkflow.ts,
automationDefinition.ts, architecture_commit.rs, automation_worktrees.rs,
agent_sessions.rs and conversation_store.rs. Read architect prompt templates
and existing session/recovery checks.

1. Establish one logical Architect per project with a durable shared
   conversation and one authoritative provider/session/account binding.
   Reuse existing Architect settings and transport. Define per-turn origin
   (interactive, maintenance, repair), turn/run ID, context, permission,
   provider/session identity and completion state. Preserve previous sessions
   and logs. For existing separate sessions, select the user's current
   interactive session as canonical when valid; offer explicit selection if
   there is ambiguity. Transfer relevant history through supported provider
   mechanisms and documented durable architecture records; do not fabricate
   merged native session IDs or silently discard history.
2. Serialize turns per project with a durable queue. Interactive sends and
   automatic dispatch use the same coordinator. Preserve queued input on app
   restart, cancellation, or model/provider switch. Bind intended context and
   account when executing, surface changes and recover exact interrupted turn.
   Independent projects may run concurrently. Do not interrupt an active turn
   merely to start another.
3. Separate execution context per turn from reusable session context. Automated
   turns must operate on the exact isolated checkout and approved SHA with the
   existing worktree/commit guard; interactive turns use their selected project
   context. Verify each provider supports safe resume with changed cwd/tool
   permissions; if it cannot, use an explicit capability-aware session transition
   with retained visible history and durable document context. Never silently
   reuse stale checkout/tool credentials or grant interactive turns automation
   authority. Preserve the user's model/provider/effort choice and warning.
4. Mark automated turn prompts, progress and responses as such in persisted
   transcript metadata. Default main Architect view filters these turns;
   optional reveal with compact per-turn markers. Automation logs retain the
   exact per-run slice and link to shared session without importing all chat
   history. Shared session still sees automated context. Preserve scroll and
   drafts, activity indicators, normal conversation exclusion, provider switching,
   log retry/resume, checkpoint-only rendering and archived history. Avoid
   duplicate transcript storage and repeated full bootstrap prompts.
5. Selective maintenance: extend Review's validated verdict with architecture
   disposition (none, needed, uncertain) and concise durable decision evidence.
   Default legacy/missing/uncertain verdict to current maintenance behavior.
   Use deterministic paths/provenance to bypass architecture-only loops; do not
   infer architectural significance solely from filenames. Existing documented
   changes, typo fixes and routine implementation can pass directly to native
   delivery. Significant invariants, ownership, interfaces and design decisions
   enter Architect. No-change maintenance emits exact original approved delivery.
6. Reuse native architecture child validation. Check eligible paths, provenance,
   parent, diff diagnostics and local links; run applicable documentation checks.
   Routine validated documentation can proceed to delivery under explicit policy.
   Changes to global agent instructions, critical invariants or unresolved
   contradictions require semantic Architect review; repair amends exact rejected
   unpublished child. No recursive architecture review of architecture-only work.
   Maintain current approval and release context through Batch 1.

## Acceptance fixtures

Two projects concurrently; interactive/automation interleaving, restart with
queued and active turns, model and provider switch, old dual-session migration,
unavailable/account mismatch, hidden versus revealed messages, per-run log
slices, prompt bootstrap only on first valid session, repeated no-change
maintenance, architecture child and rejected repair, missing/uncertain Review
verdict, release and local-only delivery. Test exact checkout and parent SHA
under resume, unchanged user checkout, scroll restoration and zoom.

Run npm run build and check-conversations.mjs, check-conversation-display.mjs,
check-conversation-activity.mjs, check-conversation-recovery.mjs,
check-agents.mjs, check-saved-prompts.py, check-handoffs.py, and relevant
WebKit checks at 100/140/150% zoom. Native changes require Rust checks.
