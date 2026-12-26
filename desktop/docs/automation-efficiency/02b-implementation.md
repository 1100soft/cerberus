# Batch 2b implementation handoff

Branch `automation/batch-2b-architect`, based on e495671 (accepted Batch 3
integration). Implementation commits 5eb1bee and 2c5e638. Implementation is isolated in the sibling worktree. No live
workflow definitions, account assignments or project checkouts were modified
during implementation. No paid provider turn, live delivery or email was
initiated for validation.

## Implementation

- `agentChats.ts` owns the project Architect lease, turn metadata and
  context exchange. The project preference for the currently selected
  interactive chat continues to identify the canonical interactive session.
  Previously separate interactive conversations stay available through the
  session selector. Completed historical responses from another context are
  bounded and supplied as context data. Repository decision documents remain
  the durable architecture record.
- `architectQueue.ts` persists interactive messages before dispatch, with
  the selected session, account, model, effort, permissions and input.
  Dispatch uses the existing agent transport. On restart, a dispatching input
  with a durable conversation record belongs to conversation recovery; a
  dispatch without evidence remains blocked for inspection. The interactive
  reader offers explicit continuation of a recorded interrupted turn in its
  original session with the original account and permissions. Queued messages
  retain their original input across provider switches. A different selected
  session requires restoring the original selection before retry.
- The scheduler coordinates maintenance and repair through the same lease
  and retains native handoff queues. Commit-only Architect events persist
  until the first durable run log; restart reconciles them against existing
  logs. The critical reviewer remains independent. Existing recovery
  reservations and worktree/commit guards remain in use.
- The transcript records schema-1 origin, run/turn identity, profile,
  mode, checkout and commit, provider session and completion state. The
  Architect reader defaults to interactive messages and can reveal automation
  history. The run log captures the assistant messages tagged for its own
  run. Untagged legacy records continue through the previous recovery path.

## Provider capability boundary

The Codex native resume resolver checks the session's repository and account,
and validates its rollout cwd. Existing Cursor/Claude/Copilot adapters do
not establish a verified combined cross-checkout, per-turn credential and
permission transition. This batch therefore uses the separate-native-session
fallback for all providers. Existing automation session groups may reuse a
native session in their established isolated worktree when its provider,
profile, permission and model are compatible. A maintenance turn retains the
approved revision and existing worktree advance guard. Interactive transitions
use the existing fresh-session behavior, with historical data supplied to the
new context. No provider history IDs are merged.

No workflow schema change is required. Historical automation conversations
that can be matched to existing role definitions are identified without
deleting their sessions. An ambiguous legacy session remains available
through its original log. The original automation account and provider
configuration continue to govern automated work.

## Validation and outstanding acceptance

Passed the production build (type checks, dropdown/style checks and Vite),
`check-chat.mjs`, `check-conversations.mjs`,
`check-conversation-display.mjs`, `check-conversation-activity.mjs`,
`check-conversation-recovery.mjs`, `check-agents.mjs`,
`check-automation-config.mjs`, and `check-automation-recovery.mjs`.
The recovery fixture also exercises different checkout and permission
transitions, concurrent project leases, filtered transcripts, exact run
slices and restart of queued user messages. The chat fixture was updated to
use the typed busy preflight contract introduced by Batch 3.

The standalone WebKitGTK viewport fixture passed at 900×620, 1100×700,
1720×1080 and 2200×700, including the new Architect controls at 100%, 140%
and 150% zoom. Live-component WebKit checks including saved prompts,
handoffs, and dropdown interaction remain pending. The user's existing Tauri development server owns
port 3000 and serves the original checkout, so it was left running. There are
no Rust source changes. The provider capability checks exercise the
conservative frontend policy and existing native contract, without live
provider invocations.

Remaining acceptance gaps include verifying the shared queue across
composite automatic conditions and manual automation requests, comprehensive
crash windows for queued automatic dispatch, explicit recovery of ambiguous
legacy sessions, and actual provider-specific resume capability evidence.
The interactive queue and queued commit inputs use browser storage
subject to its quota. A durable cross-process queue transaction and unified
authoritative account selection across existing workflow definitions remain
follow-up work. Verify these boundaries before live activation or integration.
