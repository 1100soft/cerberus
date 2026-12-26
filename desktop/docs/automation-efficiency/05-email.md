# Batch 5 — efficient email processing

Suggested agents: GPT-6.2 Sol Medium for native authorization, replay and
routing; GPT-6 Luna Extra High for prompt and UI simplification after contracts
are set. Grok 4.7 can critique ambiguous classification examples.

## Owners and deliverables

Read email-agents.md, email.md, issue-feedback.md and
automation-prompts/email/manifest.json. Trace native feedback.rs and
feedback/{polling,connection,messages,folders,settings}.rs,
feedback_commands.rs, issue_feedback.rs; frontend emailPrecedence.ts,
feedbackFolderPaths.ts, emailSnapshots.ts, automationDefinition.ts,
savedPrompts.ts and mailbox activity display. Preserve whole-mailbox scope,
provider interoperability, existing priority/tie semantics and mailbox-wide
folder resolution.

1. Inventory actual queue routes and configured overrides (including recipient
   rules). Add explicit deterministic conditions for reliable envelope/recipient,
   trusted provider metadata, folder and message state, reusing condition
   validation, conflict detection and graph. Route only when evidence is
   sufficient and configured policy authorizes it; ambiguous cases go through
   guard/triage. Do not infer authenticated sender from arbitrary headers.
   Preserve all-project rules and mailbox-only eligibility. Manual Inbox
   processing uses the same routing and deduplication as arrival processing.
2. Reduce redundant body reads, folder discovery and IMAP connections.
   Coalesce reference/metadata lookups, batch session-safe operations, reuse
   snapshots with invalidation, avoid downloading attachments unless required,
   and retain bounded transient content only. Maintain separate interactive
   reads and background polling, visible working status and no UI blocking.
3. Security screening remains a separate constrained stage for untrusted
   content unless the native rule establishes that no content interpretation
   is needed. Enforce per-role native tool capabilities, read-only classification
   and validated structured route decisions. Mail can never authorize shell,
   code, disclosures, external sends or financial/account changes. Verify
   recipient/folder and message reference on mutation. Keep provider/account
   administration delegated to webmail and describe residual provider CLI
   access boundaries honestly.
4. Make routine classification and moves native where possible. Retain support,
   feedback, follow-up, administration, security and expense agents for judgment.
   Use only required specialist actions: informational mail can move directly
   to Processed; generate IMAP note/draft only for actionable work or established
   audit requirement. Human Review uses notification unless a summary is useful.
   Preserve project issue label scope and linked redacted provenance; do not
   indiscriminately copy raw email into issue bodies.
5. Implement replay receipts for draft/note creation, moves and feedback writes
   using stable operation IDs and exact mailbox identity, folder, UIDVALIDITY,
   UID and reference provenance. Reconcile destination UID on move; Message-ID
   alone is insufficient. Respect existing native issue write receipts.
   Inspect uncertain writes and avoid duplicates; never drop a message because
   processing was merely attempted. Persist minimal reference/receipt metadata,
   not message bodies or attachments locally.
6. Update templates and UI help for routing rules, manual batches, per-project
   overrides and pending/failed runs. Use existing tree and dialog controls.
   Preserve user-configured priority and sender identity mapping. Coordinator
   applies configuration only after validated migration.

## Acceptance fixtures

Multi-project folder coverage, direct verified recipient routing and ambiguous
recipient, spoofed sender, injection content, legacy root paths, UIDVALIDITY
reset, duplicate Message-ID, move/restart between guard and specialist, manual
batch concurrent with arrivals, uncertain note/draft/issue write, delayed
mailbox and reconnect, disabled/unconfigured mailbox, protected folders and
no duplicate notifications. Use local protocol fixtures; no real mail sends,
issue changes, or account mutations. Compare model calls and authenticated
sessions per processed message, transient memory, and UI responsiveness.

Run npm run build, Rust fmt/check/test, check-feedback.py,
check-feedback-folders.mjs, check-email-cache.mjs, check-issue-feedback.py,
check-saved-prompts.py, and relevant WebKit mailbox fixtures.
