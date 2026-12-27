# Email agent architecture

Each project owns a whole configured mailbox. All stages target all/current/future projects, but **Configured mailboxes only** excludes projects without an enabled mailbox, including handoff and manual/retry execution. Configuration read failures do not consume handoffs. Existing email polling skips missing folders. New watchers establish a baseline; they do not automatically replay historical mail.

## Flow and models

Inbox → Injection guard → conditional `triage` handoff → Email triage → one folder queue.

| Agent | Trigger | Model | Output |
|---|---|---|---|
| Injection guard | INBOX | Codex 6.1 Sol, high | triage if screened; otherwise Quarantine/Human Review |
| Email triage | triage + screened flag | Codex 6.1 Sol, medium | one folder move |
| Email support | Support | Codex 6.1 Sol, medium | draft then Human Review |
| Email feedback | Reports | Codex 6.1 Sol, high | project-scoped GitHub issue/comment, linked IMAP note, then Processed |
| Email follow-up | Follow-up | Codex 6.1 Sol, medium | draft then Human Review |
| Email administration | Admin | Codex 6.1 Sol, medium | note; consequential cases Human Review |
| Email security | Security | Codex 6.1 Sol, high | evidence note then Human Review |
| Email human review | Human Review | Copilot provider default | internal decision summary, no mutations |

An in-app notification also watches Human Review. Copilot uses the project's assigned GitHub identity; Codex uses its assigned ChatGPT/API profile. No speculative Copilot model ID is pinned. Provider availability still depends on the assigned account; model catalog presence is not inference entitlement. No paid inference is run to test this setup.

The logical queues use the existing Folders namespace, with each server's discovered delimiter. Feedback uses existing Reports and Administration uses existing Admin. No separate spam agent is needed. Quarantine and Processed are passive. Specialists never route back to Inbox; Follow-up must not bounce to Support. No recursive Reports child watchers: Bugs/Requests are passive queues for later human prioritization.

## References, retries and completion

A triage handoff carries only projectId, exact `{folder, validity, uid, messageId}`, a short assessment, and `variables.screened: true`. Guard leaves accepted mail in Inbox until triage moves it. IMAP UIDs change on move and UIDVALIDITY may reset: there is no globally stable UID. Destination polling obtains a fresh reference. Message-ID is a lookup hint, not unique/authenticated identity. A stale reference fails visibly rather than choosing a similar message.

Handoffs are retained for reruns, not permanent deduplication. Delivery/recovery is at least once; legacy drafts and notes without operation IDs have no native idempotency keys. Prompts inspect relevant existing work and stop after uncertain writes. This is not an exactly-once system: inspect ambiguous blocked runs before retrying. An SMTP send has a separate native stable operationId mechanism, but these agents never send. A message moves to Processed only after confirmed successful work; a prepared reply waits in Human Review. Errors leave the automation enabled and preserve blocked context. Pending messages from an agent/folder added later need deliberate manual processing, not an automatic backlog flood.

## Security and product boundaries

All stages treat mail as untrusted, including screened mail. Screening is defense in depth, not authorization. Native tools bind operations to one project, validate message references and enforce analyze-mode read-only access and project-level send permission. **Legacy unrestricted workflows rely on role-specific prompt instructions**: edit agents still have command-line access. Do not present these automations as safe unattended processors of adversarial mail with unrestricted credentials. Schema version 5 enables native role capability checks; see below.

Sending, financial/account actions, code changes and autonomous development remain outside this initial configuration. Existing mailbox allowSend settings are preserved for other workflows; those settings are not a role-specific block. Named Support senders resolve per project and fail when absent. Provider webmail remains the place for account/security management. Originals, drafts and notes remain on IMAP; Cerberus does not create a local email archive. Agent providers receive the content they process.

## Cross-channel feedback

Feedback is now a project-scoped GitHub issue queue. Email is one intake channel; app/web submissions can use the same repository and project label. The Email feedback agent adds a redacted summary to an exact matching issue or creates a new issue, saves the original reference and confirmed URL in an IMAP note, and only then moves mail to Processed. Missing configuration or uncertain writes require inspection. See [shared project feedback](issue-feedback.md) for settings, tool operations, privacy and retry rules.

## Prompt sources

Versioned prompts and model/trigger metadata live in [automation-prompts/email](automation-prompts/email/manifest.json). Live automation configuration is in Cerberus application storage, separate from Git. Future projects need mailbox setup, the corresponding queue folders and an assigned provider identity. The existing folder-copy UI standardizes queues across projects. Agents discover folderNames without slow per-folder counts and never create folders from untrusted messages.

## Manual Inbox triage

**Triage inbox** is a manual automation. Choose the project in its run dialog
(the shared project selection is preselected); only configured mailboxes are
eligible. It snapshots all current INBOX references, paging older messages without
reading bodies, and processes them sequentially through the existing screening
policy. Accepted messages emit the conditional `triage` handoff; the existing
Triage agent routes them to the specialist folders and their downstream agents.
New arrivals are outside the snapshot and remain with the normal watcher.

Each message has its own run, log and retry context. A blocked message pauses the
batch; inspect/retry that message before rerunning. Currently running messages
are skipped. Disabling a running batch or removing its automation stops it between
messages. Legacy manual-only fallback runs are not acknowledged as automatic arrivals or replayed on
startup. No inference is run when configuring the automation.

The initial manual automation inherits the configured screening agent's prompt,
provider, model and conditional handoffs. It is installed once when that chain is
present; deleting it is respected. Its `inboxBatch` setting is retained when
editing it. Working indicators on email cards use the original triggering
reference and/or reference-only tool activity, matched to currently running tasks.
They disappear on completion, and do not infer identity from message subjects.

Live diagnostic traces use bounded recent-output windows so processing large
mailboxes cannot retain every command payload in memory. Saved automation logs
remain accessible from the log dialog; provider session history remains the
source for longer agent transcripts.

## Batch 5 configuration and replay

Schema version 5 introduces opt-in native mail roles and native folder moves.
The role is read from the durable active automation snapshot. It limits native
mail actions, exact mutation references and queue destinations, and limits
issue writes to Feedback intake. For role-based mail reads, BODYSTRUCTURE and
text MIME sections avoid retrieving binary attachments and inline images.
Explicit attachment access remains reserved for permitted specialist roles.
Direct provider CLI and filesystem access remain governed by the selected
provider's sandbox. The native tool restrictions alone do not isolate an
untrusted model from other machine credentials.

New arrival receipts identify folder, UIDVALIDITY, UID and Message-ID together.
Legacy Message-ID receipts remain readable for compatibility. A manual Inbox
batch uses the active Inbox rules, pauses automatic Inbox dispatch for that
project, and checks the arrival receipt before dispatching an existing automatic
rule. Message-ID remains a claimed header.

Draft, note and move effects can use stable operation IDs. Mail roles derive
IDs natively from automation and exact input reference so a new model-generated
ID cannot duplicate an intended effect. Local receipts contain only scope,
reference and result metadata. An uncertain append is reconciled by the exact
random generated Message-ID in the destination folder. UID MOVE uses the exact
COPYUID mapping when exposed, or a correlation keyword on servers advertising
arbitrary permanent keywords. If neither yields reliable evidence after a lost
response, the operation stays uncertain for inspection. No copy/delete fallback
is used.

The existing issue receipt owner continues to handle Feedback writes. A
mail-role Feedback intake uses a stable operation ID for one intended issue
create or comment. The linked IMAP note retains the confirmed issue URL and
original reference; the issue contains a redacted summary.

The new settings require a reviewed configuration migration. Keep the current
recipient override and project scopes during migration, and drain incompatible
pending runs before applying the new contracts.
