# Agent recovery architecture

## Conversation writer conflicts

The legacy `run_agent` command can reject a Codex continuation when another
client owns the conversation writer. Its exit error can be generic, with the
specific `already has an active writer` diagnostic in streamed activity.
The conversation owner, `agentChats.ts`, adapts this diagnostic to a typed
`busy` failure with phase `preTurn` so the original message can be retried in
the same conversation once the writer is available.

The adapter applies only to an otherwise unknown, non-retryable rejection
with the specific diagnostic in captured activity or the failure message.
An observed turn-start event, response text, or edit evidence disables this
fallback. The shared `automationRecovery.ts` policy owns retry eligibility.
The wider rules for accepted and uncertain turns, exact-session recovery, and
durable automation retry reservations remain in the
[Batch 3 recovery record](../desktop/docs/automation-efficiency/03-implementation.md#coordinator-provider-recovery-follow-up).

Use the [chat fixture](../desktop/scripts/check-chat.mjs) to verify that a
streamed writer-conflict diagnostic and generic exit rejection allow retry
with the original session and without duplicating the prompt. When changing
the adapter, verify that observed turn activity and unrelated diagnostics
cannot grant retry through this fallback.

## Architect coordinator ownership

`ConversationStore` explicitly unlocks the Architect coordinator file on
drop. Provider child processes can inherit a handle, so closing the parent's
handle alone can leave a subsequent Cerberus process unable to claim the queue.
