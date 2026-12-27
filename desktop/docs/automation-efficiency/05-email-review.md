# Batch 5 coordinator review — replay and routing follow-up

Reviewed 2026-12-27. Implementation 668cce4 and handoff 7def3a2 are on
automation/batch-5-email in the isolated cerberus-batch5 worktree, based on
f25b72d. The branch is clean and its complete diff passes git diff --check.
Grok's review accurately identifies two rollout-blocking defects. Accept the
native role, exact arrival identity and replay design as a development
checkpoint. Finish the following before integrating or migrating live mail.
No real mailbox message or workflow was modified during this review.

## Implementation follow-up

Suggested model: GPT-6.2 Sol Medium. Continue on the existing Batch 5 branch.
Reuse the existing native mail transport, folder, policy, effect receipt,
arrival and scheduler owners. Preserve old definitions and GUI/CLI actions.

1. Fix manual Inbox snapshot recipient coverage. collectInboxReferences calls
   the normal native list and preserves its recipients, read and starred
   fields. feedback/messages.rs list fetches HEADER.FIELDS without To, Cc,
   Delivered-To or X-Original-To, so the recipient rules receive empty
   claimed address data. Reuse header_recipients and a bounded header-only
   fetch for both entry points. Preserve paging, UIDVALIDITY, stored receipt
   identity, priority ties and concurrent arrival handling. Add an actual
   protocol fixture asserting fetched fields and a manual-versus-poll routing
   fixture using the same address/state, including multiple conflicting
   recipients, missing metadata, partial folder coverage and a new arrival
   while the batch is running. Do not treat generic IMAP headers as verified
   delivery or sender authentication.

2. Fix durable move completion. feedback.rs calls Effect::finish with
   reference:null after a successful UID MOVE when moved_reference and
   reconcile_move yield no exact destination reference. This permanently
   turns an unverified effect into success and skips reconciliation on replay.
   Require a verified, unique destination reference from exact COPYUID or
   the persisted correlation marker, including UIDVALIDITY/UID and original
   Message-ID verification. If the command succeeded but the mapping cannot
   be established, retain the receipt as uncertain and return actionable
   uncertainty. Do not redrive UID MOVE, issue copy/delete, search by only
   Message-ID, or let the specialist report Processed based on an uncertain
   move. Legacy result records with missing/null references must not become
   confirmed replay receipts; reconcile with their original marker if possible
   and otherwise keep them blocked. Preserve intentional legacy interactive
   moves, which have a different response contract.
   Test success without COPYUID/keywords, missing or multiple marker results,
   incorrect destination UIDVALIDITY, lost response, crash after server
   success before receipt, concurrent retries and legacy receipt migration.
   Confirm replay never issues a second mutation for uncertain effects.

3. Harden role access boundaries. Policy::validate currently returns early
   for every list and read action anywhere in the mailbox. Guard and Triage
   primarily need exact triggering content; specialists may need bounded
   relevant thread evidence. Enforce at least exact-trigger reads for Guard
   and restrict related context through a narrowly scoped, bounded native
   lookup where needed. Preserve legitimate bounded support/follow-up and
   specialist thread context, folder discovery and attachment use for the
   appropriate roles. Role-specific tools must fail closed if their active
   run snapshot or expected source is missing; preserve ordinary interactive
   mail use through its existing unscoped path. Verify cross-project isolation,
   wrong UID/UIDVALIDITY, unrelated folder/body requests, injection-derived
   writes, protected folder targets and Feedback-only issue writes. Document
   that provider full CLI access is a separate capability with residual risk;
   native role enforcement alone is not a provider sandbox.

4. Prepare a reviewed screened Expense routing migration. Live Expense now
   watches INBOX at priority 1 while Guard is at priority 2, so the current
   recipient override bypasses screening. Generic To/Cc and delivery headers
   are claims useful for routing, not authenticated authorization. Keep a
   common Guard for all Inbox mail; after a successful screened handoff,
   Triage must preserve the existing configured recipient classification and
   choose the Expense queue only for the matching scoped project when that
   queue exists. Do not hard-code a project ID, provider account, address,
   server delimiter or folder creation into generic code. Use existing
   mailbox-wide folder outputs/coverage and configured routing conditions.
   Draft explicit migration steps for a missing destination, including
   creating a real server folder using the existing scoped folder operation
   with the user's intended target. Preserve the existing Expense accounting
   integration, identity/evidence checks and user-customized prompt. Never
   widen its accounting authority. Validate the guard-to-triage-to-specialist
   restart path and exact original/destination UID correlation, with no mail
   or accounting system side effects in fixtures.

5. Complete the outstanding WebKit mailbox and workflow checks
   (check-feedback.py, check-issue-feedback.py, check-saved-prompts.py and
   relevant folder/viewport fixtures at supported zooms), and the existing
   integration/recovery tests. Port 3000 is currently owned by the main
   Tauri dev session. Use existing isolated fixture support (Vite middleware
   as in Batch 2b or a coordinated authorized test origin) without terminating
   the user's session or using its unrelated checkout. Add focused native
   protocol and route fixtures for the above defects. Keep the body/attachment
   optimization evidence and note any unmeasured runtime costs. The goal is
   fewer actual redundant model calls and mailbox operations, rather than
   introducing a new inference pass just to measure or summarize.
   Improve explicit attachment section fetch only if supported cleanly by
   existing MIME code; otherwise keep that as a documented performance
   limitation, rather than delaying the correctness fixes.

## Coordinator activation gate

After the follow-up passes, integrate the isolated commit, rebuild and
verify against the current checkout. Use the revision-aware schema-5
workflow transaction. Preserve actual current project scope, mailbox
configuration, sender identities, per-project overrides, priorities and
enabled states. Assign roles to existing guard, triage and specialist
definitions and the manual batch, checking exact destination coverage.
Resolve the Expense route before switching it. Keep Human Review
notification; eliminate routine agent summaries only where the current
workflow has no separate decision or evidence requirement. Native
informational moves require an explicitly authorized, already-configured
folder/state route. Avoid inventing new queues or moving existing mail
solely for rollout testing. Pending deliveries retain their original run
snapshots. Verify actual live receipt and model-call observations afterward.

Grok's review reran the 69 native feedback/issue tests. Coordinator
independently reran check-automation-config.mjs, check-automation-recovery.mjs,
check-feedback-folders.mjs and check-email-cache.mjs, all passed. Native
full-suite and other validation results are reported in the delivery handoff.
The two confirmed defects are why the isolated branch is retained pending
follow-up, not a requirement to redesign the existing implementation.

## Earlier batch live observation

As of this review, retained Review logs with the Batch 4 prompt show two
completed runs with complete verdicts and three blocked/error runs with
missing verdicts. The ordinary f25b72d approval recorded architecture none,
architectureMaintenanceBypassed=true and publish output; native Publish
completed. This is the first observed live one-model-call ordinary path.
The other completed verdict also said none but conservatively took the
architecture route. These are a small set of retained runs, not a billing
or workload-wide estimate. Continue observing rather than changing the
approval fallback based on this sample.
