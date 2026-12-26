# Batch 2b implementation and review follow-up

Branch `automation/batch-2b-architect`, rebased from the reviewed checkpoint
76c78de onto current wip 806df17 (including the accepted Batch 3 recovery,
writer-conflict recovery and 150% zoom fix). Follow-up implementation 2459cee. The work remains isolated for
coordinator review. The user's live Tauri process and workflow definitions
were left in place. The validation used disposable repositories and mocked
provider/network operations.

## Shared Architect

- `agentChats.ts` presents one project transcript across its native sessions.
  The canonical interactive session remains the user's execution selection.
  Earlier sessions and their original provider IDs are retained; copied
  messages are deduplicated by original message ID. The transcript shows
  interactive history by default and can reveal tagged maintenance and repair
  prompts, progress and responses. Its scroll key belongs to the project.
  Run logs retain only messages belonging to the original run ID.
- `architectQueue.ts` owns the version-2 coordinator document in the existing
  native conversation database (`conversation_store.rs`). A native process
  lock and SQLite compare-and-replace transaction guard the revision.
  Interactive input, canonical session selection, account binding, ready
  automatic turns and partial condition sets share this storage. A turn is
  reserved durably before dispatch; separate projects can proceed concurrently.
  Browser quota does not limit desktop queue writes. A failed write leaves the
  previously committed document intact. The state record has a 16 MB limit.
- The scheduler transfers complete Architect condition sets into that queue
  transactionally before removing them or claiming a handoff. Automatic turns
  retain the exact branch/SHA, selected handoff, CI attempt, conditions and
  workflow revision. The account resolved from existing settings is captured
  when available. A disconnected explicit assignment retains its identity.
  Execution revalidates the definition, target, account and original native
  handoff flags. A changed definition or account produces a visible blocked
  input or run rather than switching accounts silently. Manual Run once uses
  the same queue. The existing durable retry attempt reservation remains the
  recovery owner, subject to the Architect process ownership and project lease.
- After a restart, a reserved interactive turn with a conversation checkpoint,
  or an automatic turn with its exact run log, belongs to existing recovery.
  A dispatch with no checkpoint remains blocked for inspection. Deferred
  preflight conditions retain the original queue input and retry after a delay.
  Queued follow-ups bind to a preceding turn's newly created session when the
  intended account, provider, permissions, model and effort agree. Other
  session/account changes remain explicit. Interrupted interactive turns can
  continue in their saved native session through the queue.
- The current session preference is migrated to native storage. A sole legacy
  interactive session with a saved provider reference is selected automatically
  when there is no existing preference. Multiple earlier sessions remain
  explicitly selectable. Legacy browser interactive and commit inputs migrate
  after their native replacement is durable; incompatible legacy commit
  revisions remain retained for inspection. No workflow definition schema change
  is required. Existing enabled states, role instructions and account routes
  remain in use.

## Provider capability and authority

The project transcript is shared even when native provider sessions require
different execution contexts. The native Codex resolver validates the exact
repository location, provider/account and rollout. A new native fixture creates
a disposable Git repository and linked checkout at the same approved SHA,
proves that an interactive session resolves in its original checkout, and
proves that resuming it in the linked automation checkout is refused. Both
working trees remain at the approved commit.

The existing Codex subscription transport fixture now checks read-only,
workspace-write and full-access resume parameters, including cwd, exact
session ID, account verification, workspace writable roots and turn approval
policy. The CLI adapter also sets its explicit sandbox on resume. Codex can
therefore reuse an existing verified session in the same checkout when the
user changes permission mode. Cross-checkout reuse would require changing
the native resolver's ownership contract and verifying safe transitions in
the actual provider runtime. Other providers have no verified combined
cross-checkout, per-turn credential and tool-permission contract; the fallback
retains their separate native sessions. The current interactive binding and
the automated workflow's configured account remain explicit, so this limitation
cannot force a configured provider change.

Bounded recent authored history and completed responses from other Architect
sessions supply context when changing providers or native execution contexts.
The current repository's architecture documents remain the durable source of
accepted decisions. Automated maintenance and repair preserve their established
isolated worktree and approved-revision guard. Critical architecture review
remains independent. Native delivery and selective maintenance contracts are
unchanged.

## Review findings and verification

The follow-up addresses the review's split-queue, browser-quota, pending-event
reservation, shared-transcript, canonical migration and missing-test findings.
Automatic and interactive turns use the same coordinator document and
reservation lifecycle, with per-run recovery delegated to the existing native
conversation and automation-log owners. Cross-checkout native sessions remain
the explicit, verified/conservative provider capability fallback.

Actual checks on the rebased implementation:

- Production build, TypeScript, stylesheet and dropdown integrity checks passed.
- `check-chat.mjs`, `check-chat-persistence.mjs`,
  `check-conversations.mjs`, `check-conversation-display.mjs`,
  `check-conversation-activity.mjs`, `check-conversation-recovery.mjs`,
  `check-agents.mjs`, `check-automation-config.mjs`,
  `check-automation-recovery.mjs`, and `check-ci-access-notice.mjs` passed.
- The coordinator fixture covers native revisioned writes while browser quota
  is exhausted, composite automatic inputs, project ordering, independent
  projects, newly created session binding and uncertain dispatch on restart.
- `check-saved-prompts.py` and `check-handoffs.py` passed on an isolated
  HTTP fixture server using Vite middleware and an OS-selected local port.
  The existing Tauri development server on port 3000 was left in place.
- `check-architect-ui.py` passed in WebKitGTK, covering earlier native-session
  history, deduplication, automated reveal, keyboard selection, Escape,
  outside-click dismissal and scroll preservation at 100%, 140% and 150%
  zoom. One early attempt caught the fixture opening the dropdown during
  layout-generated scrolling; the settled-layout check subsequently passed.
- `check-viewport.py` passed at 900×620, 1100×700, 1720×1080 and 2200×700.
- `check-native-delivery-dispatch.py` passed ordinary delivery, selective
  bypass, staged maintenance, critical review, repair, release, fallback and
  retry paths. Its new interleaving case holds an interactive Architect turn
  open while a complete commit + handoff maintenance input queues, then checks
  the exact approved SHA, isolated checkout, original account and automated
  permission mode on execution. The fixture counted 13 native deliveries and
  25 automation model calls, including the necessary review/repair paths.
- Native `cargo check` and `cargo test` passed (294 library tests, six
  intentionally ignored, four integration tests). The new checkout and
  coordinator state tests passed. The expanded Codex permission-mode
  transport fixture passed a subsequent targeted native test. The repository
  already fails whole-crate `cargo fmt --check` on wip (546 diff hunks).
  The new native storage code and added native functions/test are formatted;
  the remaining formatting hunks are existing code.

No live paid model invocations verified cross-checkout provider behavior.
The existing strict native resolver and explicit transport parameters are the
acceptance evidence for retaining separate cross-checkout native sessions.
Coordinator review and the existing revision-aware rollout gate still apply;
the implementation has not been activated against production workflows.

Coordinator follow-up: the bounded cross-context bridge now includes recent
completed interactive user messages as well as assistant responses, scoped to
the same project, with role/origin and a 12 KB JSON budget. Historical content
is supplied as data under the current turn's instructions. Automatic prompts
contain ephemeral execution instructions and are retained in their logs instead
of being copied into unrelated execution contexts. The delivery fixture now
asserts that queued maintenance receives the interactive decision.

## Coordinator acceptance and live integration

Accepted bb9259e with the authored-context bridge follow-up at 9f2b40a.
The coordinator accepts one logical Architect per project with a shared
durable turn queue and transcript. The existing provider/account choices
for interactive and automatic execution remain explicit and independent.
The actual checkout capability test refuses cross-checkout Codex resume,
so native sessions remain separate wherever the provider cannot establish
safe context/permission transitions. This preserves the chosen automated
provider and avoids granting interactive turns automation authority.
Batch 3 remains the single retry owner; its automatic retry path reserves
the same project Architect lease and waits for queued/active turns.

Independent checks on the follow-up passed conversation recovery,
conversation formatting and display, the expanded native delivery dispatch
fixture (including the authored interactive context assertion), and production
build. On the integrated checkout, all seven targeted native architecture
tests passed, including native checkout refusal and durable coordinator
storage. The Architect WebKit fixture passed after an initial intermittent
session-options bounds failure. Full native-suite results are from the
implementation agent's handoff. No paid inference was required for these checks.

Fast-forwarded wip from 806df17 to 9f2b40a. The running Tauri dev session
rebuilt, and read-only inspection of the live native conversation store
confirmed a schema-2 coordinator with three migrated bindings and zero
queued turns. Existing settings and workflow definitions were preserved.
No manual production action was invoked.

## Live efficiency observation for Batch 4

Retained logs in the preceding 24 hours included two completed native
Publish and two completed native Integrate runs. The only logged
schema-1 architecture verdict was needed (Batch 2a's own architectural
change). Several subsequent Review approvals had the live selective rubric
in their prompt, but their retained handoffs omitted reviewVerdict entirely.
The conservative legacy fallback therefore kept Architect in the chain.
For example, the ordinary documentation checkpoint e495671c and correction
approvals 3e001f1e and 806df171 all omitted the verdict from the persisted
approval. This is an actual prompt/response completeness issue, not a
failure of the selective bypass fixture. Batch 4 must prioritize a compact,
explicit approval/verdict contract and measure missing verdicts on real
work; preserve the conservative fallback for historical/ambiguous approvals.
