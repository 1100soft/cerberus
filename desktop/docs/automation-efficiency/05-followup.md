# Batch 5 coordinator follow-up

Implementation commit: `c99a259` on `automation/batch-5-email`.

This follow-up addresses the coordinator's
`05-email-review.md` against the isolated Batch 5 branch. The main checkout,
live definitions, configured mailboxes and accounting system were left in
their existing state.

## Implementation

- The manual list and arrival poll use the same recipient parser and bounded
  header-only address fields (To, Cc, Delivered-To and X-Original-To).
  Poll metadata also includes FLAGS; a missing arrival header is reported
  rather than converted into an empty recipient match. Paging, exact arrival
  identity, priority comparisons and existing manual Inbox exclusion are
  preserved.
- The replay-aware move owner persists completion only after verifying
  a unique destination UID and UIDVALIDITY and checking the original
  Message-ID. An exact COPYUID mapping is checked against the destination;
  otherwise a persisted correlation keyword can establish the mapping.
  Successful commands with unavailable evidence retain an uncertain receipt.
  Legacy null/missing mappings are cleared as completion evidence, then
  reconciled with the original marker if possible. Reopening or concurrent
  retry cannot issue another move for an existing uncertain operation.
  Interactive moves continue using their intentional legacy response.
- Native mail and issue tools bind configured roles to the actual project,
  run and role when launched. Missing, changed or stopped bound snapshots
  fail closed. Guard reads the exact triggering message; roles cannot list
  arbitrary messages or directly read unrelated references. Permitted roles
  can use the new native related-context action, derived from exact ancestor
  IDs and shared claimed correspondents in the source, Inbox and Sent.
  It batches header reads and returns at most ten ancestor headers and three
  bodies, with duplicate identities treated as ambiguous. Native mutations
  still require the exact triggering reference and allowed queue. After a
  provider turn, the scheduler checks durable role effects without making
  an IMAP request; a pending receipt blocks successful reporting and
  handoff emission. Guard cannot emit a screened Inbox handoff after moving
  that message. Feedback retains scoped create/comment authority; other roles
  have read-only issue access.
- Screened recipient routing uses the existing Expense role, recipient,
  state, project scope, priority and mailbox-wide folder paths. The Triage
  workflow must explicitly declare the actual Expense output. After the
  Guard handoff, the scheduler snapshots eligible scoped Expense destinations
  and checkpoints its native attempt. The native tool evaluates exact-source
  claimed recipients and flags, validates coverage, and moves the matching
  message with the shared receipt owner. Ambiguous matches retain the general
  Triage path; the model cannot independently select a reserved Expense
  destination. A matched route completes without invoking the Triage model.
  Errors are typed uncertain effects and retain the original snapshot for
  receipt reconciliation. Expense role definitions require a mailbox-wide
  queue outside INBOX. See the [screened Expense migration proposal](05-expense-migration.md)
  for the explicit user-scoped folder and workflow transaction steps.

The provider's full CLI and filesystem capabilities remain a separate
security boundary. Recipient and thread header claims do not authenticate
a sender or SMTP envelope. The configured recipient policy is evaluated
only after a valid screened handoff. Explicit attachment download continues
to use the existing whole-message implementation where provider section
fetching is unavailable. The role-based BODYSTRUCTURE reader still batches
only bounded text MIME sections and avoids binary attachments. An old
Message-ID-only arrival receipt cannot reconstruct exact historical UID
provenance. Servers without exposed COPYUID or preserved correlation keywords
may require human inspection of an uncertain move.

## Verification

The final full Rust library suite passed 306 tests (six existing ignored),
including 76 mail/issue tests. Offline Cargo check and frontend production
build passed. Native fixtures
cover exact requested recipient headers, duplicate Message-ID arrivals,
unavailable or invalid COPYUID, missing and multiple marker results, legacy
null-result reconciliation, exact source/destination Message-ID verification,
concurrent retries with one UID MOVE, scoped guard/specialist reads,
cross-project and missing-run binding failures, protected destinations,
Feedback-only issue writes, bounded ancestor retrieval, and the screened
guard-to-triage-to-specialist path with a new destination UID and replay.

The WebKit handoff fixture compares actual manual and polling entry points
for recipient/state rules, conflicting recipients, partial folder coverage,
missing metadata and an arrival during the manual Inbox batch. It also
checks the checkpointed screened-route snapshot, typed uncertain failure
and retry after the live specialist definition changes. No inference or
real mailbox/accounting side effects were required.

An isolated Vite middleware HTTP fixture origin used an OS-selected port
and the existing fixture URL setting. The main Tauri dev server on port
3000 was left running. The following checks passed:

- WebKit feedback, issue feedback, saved prompts, automation configuration
  UI, mailbox organization, handoffs, automation actions and native delivery
  dispatch.
- Viewport at 900×620, 1100×700, 1720×1080 and 2200×700, with the existing
  75%, 100%, 140% and 150% zoom checks. The feedback, configuration and
  mailbox organization fixtures also passed using an isolated Xvfb display.
- Node workflow configuration, recovery, Inbox batch, feedback folders and
  mail cache checks.
- Compact automation contract/history Python checks.

Several WebKit processes printed their successful result followed by a
native allocator teardown diagnostic; the fixture processes exited zero.
The additional isolated Xvfb feedback and configuration checks produced
successful results. No application change was introduced to mask a WebKit
engine shutdown diagnostic.

The native fixture demonstrates that a matched screened Expense route needs
the Guard and Expense judgment stages, with zero Triage model calls. A
legacy direct Expense trigger used one call by bypassing screening. The
screened native route adds the intended Guard judgment without adding an
extra classification model. The existing protocol evidence shows a
five-byte text section retrieved without downloading an advertised 2 MB
attachment. Equivalent live provider usage, IMAP-session counts and latency
measurements remain rollout observations; no paid or live measurement runs
were made.
