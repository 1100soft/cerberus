# Screened Expense routing migration

This is a review proposal for the coordinator. Apply it using the current
revision-aware workflow transaction after the implementation is integrated.
The existing dedicated recipient rule and its accounting workflow are valuable
user configuration. Preserve their actual scope, account, sender identity,
document evidence requirements, identity checks, configured accounting
integration, prompt, model and enabled state.

## Prepare the actual destination

1. Inspect the configured Expense workflow and project mailbox coverage in the
   current export and Email settings. Keep its existing recipient address and
   any project exclusions. The generic implementation does not embed the
   address, provider, delimiter or project IDs.
2. Choose the user's intended Expense queue in each scoped mailbox using the
   mailbox-wide folder tree. If a destination is missing, confirm the intended
   parent and leaf with the user, then use the existing Email folder creation
   operation scoped to those configured projects. The folder-copy and scoped
   creation UI discovers the server's canonical path and reports partial
   successes. Reinspect coverage after creation. Do not substitute an internal
   receipts, drafts, notes or sent folder, and do not create or move messages
   during rollout validation.
3. Verify all intended queues are selectable. Partial coverage is legitimate;
   a project with missing coverage stays on the general screened path. Resolve
   missing required coverage explicitly before activating the Expense specialist
   there.

## Stage the single workflow transaction

- Keep the existing general Guard on INBOX with `emailRole: "guard"`, no
  recipient filter, its conditional triage handoff, and its all-project or
  explicitly configured project scope. Retain the manual Inbox batch with the
  Guard role and its existing scope.
- Assign `emailRole: "triage"` to the current Triage handoff consumer. Keep the
  required screened flag. Declare mailbox-wide mail-move outputs for its actual
  authorized general destinations and the intended Expense destination, using
  the same tree paths selected in the editor (schema version 5). Use a single
  coherent transaction to preserve existing queue routes.
- Change the existing Expense agent's trigger folder from INBOX to the intended
  mailbox-wide Expense queue, keeping the claimed-recipient filter, state
  condition and project scope. Assign `emailRole: "expense"`. Keep the
  accounting configuration and user-customized prompt intact, incorporating
  only the exact-reference, confirmed move and bounded context instructions
  where appropriate. Keep its prior trigger priority relative to other
  rules in the destination queue; confirm priority conflicts in the editor.
  The role validates that its source is a queue outside INBOX.
- Remove the direct Inbox Expense override by changing that same workflow,
  preserving its identity. Check that Guard is the common Inbox intake for all
  affected projects. Review Triage output coverage and the graph, then validate
  and apply the revision-aware migration in schema version 5.
- Drain incompatible pending Guard/Expense work and retain old receipt context
  before switching. Preserve the original inputs for blocked operations;
  inspect uncertain legacy receipts before retries.

## Runtime behavior

After Guard publishes a valid screened handoff, the scheduler snapshots scoped,
enabled Expense recipient routes from current definitions. A destination must
have an explicit Triage mail-move output and selectable mailbox coverage.
The native Triage operation reads claimed recipient and flag metadata from the
exact original message. A unique matching authorized destination is moved
natively with the original reference and a verified destination receipt. The
Expense folder watcher dispatches its existing specialist from the destination
UID and keeps its configured recipient/state filters. The Triage model is
skipped for that native route. If addresses conflict, metadata cannot justify
routing, or coverage is absent, the general Triage path retains the decision.
A model-side Triage move cannot select an Expense destination reserved by the
snapshot. Unknown or questionable claims require the general screening or
human review path.

Generic IMAP address fields remain claims. The recipient match determines the
configured queue, while the existing specialist identity/evidence and accounting
authorization remain separate. The role permits bounded native email reads,
explicit specialist attachment retrieval, notes and permitted moves; it does
not grant any additional accounting operation. Provider full CLI access remains
subject to the provider's own capabilities and sandbox.

Interrupted native screened moves reuse the original snapshot and operation ID.
An unverified success is blocked. Reconciliation checks a unique verified
destination and cannot issue a fresh UID MOVE for an existing uncertain
operation. If exact mapping is unavailable, inspect the retained receipt and
mailbox before processing the evidence manually. The folder watcher supplies
the new destination UID and validity, independent of the original Inbox UID.

Run local protocol and workflow fixtures before activation. Do not send,
account for, file or move real messages solely to test the migration.
