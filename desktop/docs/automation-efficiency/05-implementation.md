# Batch 5 implementation and integration handoff

Implementation base `f25b72d` (Batch 4 active). The implementation is on
`automation/batch-5-email`, commit `668cce4`, in the isolated
`cerberus-batch5` worktree. The live checkout and active workflow definitions
were left untouched.

## Configured routes at discovery

The current workflow export contains an enabled Injection guard on INBOX at
priority 2 and an enabled Expense rule on INBOX at priority 1 for a dedicated
configured recipient. Triage consumes the screened handoff. Support, Reports,
Follow-up, Admin and Security are independently watched queues. Human Review
has both an agent and a notification at equal priority 1. Triage inbox is an
enabled manual workflow. These were read from the current definition export;
no account settings, mail bodies, credentials or message mutations were used.

## Changed owners and contracts

- Native `feedback/polling.rs` identifies new arrival receipts using exact
  folder, UIDVALIDITY, UID and Message-ID; old receipt records remain readable.
  Poll metadata includes server FLAGS and claimed address headers. Polling
  prefers the existing overview session slot, and the existing folder snapshot
  and mailbox session owners remain responsible for reuse.
- `feedback/effects.rs` owns stable operation receipts for append and move.
  It uses the existing per-mailbox process lock and atomically stores minimal
  scope/reference/result metadata. Draft and note appends use a random native
  Message-ID for reconciliation. UID MOVE uses the server COPYUID mapping or
  an arbitrary permanent keyword where supported. A lost response without
  reliable destination evidence blocks for inspection. No Message-ID-only
  move matching or copy/delete fallback is used.
- `feedback/policy.rs` derives role capabilities from the active durable
  automation snapshot and exact input reference. It restricts mailbox mutations,
  allowed destination queues, attachment access, issue writes and handoff
  publication. A guard's conditional triage payload must retain the exact
  project/reference and screened flag. Role-based operations derive stable IDs
  natively. The existing issue write receipt owner remains authoritative.
- `feedback/messages.rs` coalesces role-based header and BODYSTRUCTURE reads
  and batches only bounded text MIME sections. Explicit attachment access is
  separate. Interactive mail reads retain their existing behavior.
- `savedPrompts.ts` shares recipient, folder, message-state and priority
  matching between polling and manual Inbox processing. The manual batch holds
  the project's Inbox polling while dispatching, skips active and pending
  references, and checks the subscription receipt for configured automatic
  routes. Multiple matching recipient addresses fall back to a general rule.
  The notification entry point can opt into a native folder move before
  notifying. Native IDs, receipt reconciliation and the existing feedback
  checkpoint owner preserve retry inputs. Visible retained mail notifications
  use a stable ID to suppress repeated notices.
- `automationDefinition.ts`, the workflow parser/exporter, native workflow
  exporter, editor, graph and schema support `emailRole`, `emailState` and
  `nativeMailMove` in version 5. Existing versions and definitions without
  the new fields remain loadable. Mailbox-only scope, legacy paths, priorities,
  equal-rank ties and configured sender mappings are preserved.
- The versioned email manifest, prompts and workflow example describe role
  selection, bounded replay and an opt-in informational queue move. The
  existing Human Review notification can replace routine summary runs through
  a reviewed workflow change.

## Validation

The production frontend build passed, as did offline Rust cargo check.
The serial Rust library suite passed 298 tests, with six existing ignored
tests. The final implementation commit also passed the targeted native
mail/issue tests (68 passed). The follow-up wire fixture also reconciles a lost move response through a
correlation keyword and fresh destination UID (69 targeted tests passed).
Representative local protocol fixtures exercise
duplicate references, baseline resets, exact COPYUID, native guard capabilities,
uncertain append reconciliation and text-only MIME reads. The text fixture
advertises a 2 MB binary attachment; its protocol transcript requests only the
five-byte text section and its MIME header, instead of a full message fetch.
The explicit native-move notification path invokes no model. The local snapshot
and session reuse tests exercise the existing cache and pool. No live inference,
mail, issue or provider account mutation was performed.

Frontend checks passed for workflow configuration (including v5 examples and
invalid contracts), automation recovery, Inbox snapshot pagination, feedback
folder resolution and email cache. The repository-wide Rust formatting check
fails on both this branch and its existing Batch 4 base; the new native modules
are formatted without repository-wide formatting churn.

The three WebKit entry-point checks (check-feedback.py, check-issue-feedback.py
and check-saved-prompts.py) and interaction/zoom acceptance remain pending.
Port 3000 belongs to the live checkout's existing Vite process; repository
guidance prohibits starting a competing standalone server. No live process
was stopped. Equivalent-workload provider/model invocation, authenticated
session and UI latency measurements also remain for integration.

## Migration and unresolved acceptance

Use the existing revision-aware workflow validate/apply transaction after
reviewing the branch. Project and recipient overrides, identity mappings,
enabled states and priorities need to be preserved. Assign roles explicitly
to the existing agent definitions; keep legacy receipt compatibility and
drain incompatible pending work before switching the chain. Review the live Expense prompt and queue contract against the new
versioned Expense template. For a screened Expense queue, use explicit
mailbox-wide Triage move outputs including the actual Expense folder, and
assign the specialist to that folder. Preserve the configured recipient
classification policy during the reviewed migration. The example definitions are disabled and require
actual mailbox folder coverage. Apply the notification-only Human Review
configuration only where no summary requirement exists.

Generic IMAP address fields (including delivery headers) are claims. The
new code does not invent authenticated SMTP envelope or provider metadata.
Verified direct-recipient routing needs a provider-specific trustworthy
source. Existing configured header-based overrides retain their behavior;
the direct Expense rule still needs a separately screened route in the
coordinator's migration if it interprets untrusted content. Folder/state-only
native moves are the zero-inference path for explicitly authorized queues.

The role restrictions operate inside the native tools. Providers with full
CLI or local filesystem access remain capable of bypassing those tools;
they must not be represented as a hard security sandbox. Attachment bodies
are omitted from role reads, but explicit attachment download retains its
existing whole-message implementation. Legacy Message-ID-only receipts lack
exact UID provenance and can conservatively suppress a duplicate header;
new receipts have exact arrival identity. On servers that neither expose
COPYUID nor preserve a correlation keyword, uncertain moves remain blocked
for inspection. No automated reconciliation of those cases is claimed.
Visible notification IDs deduplicate within the existing bounded notification
history; retained activity and receipts remain the evidence following history
clearing or eviction.

Further fixture coverage is needed for full screened handoff-to-specialist
restart, manual/arrival concurrency through the native bridge, role-specific
provider interoperability and actual runtime cost. Live configuration
migration and rollout acceptance remain the coordinator's responsibility.

## Coordinator follow-up

The [follow-up implementation and verification](05-followup.md) supersedes
the earlier outstanding replay and recipient routing acceptance items.
See the [screened Expense migration](05-expense-migration.md) for the
reviewed activation proposal. Live configuration remains pending coordinator
integration.
