# Cerberus refactoring programme

The original planning snapshot was taken on 2026-12-27 at `f9eec47`.
Reconfirm the assigned integration base before starting each brief. The
planning checkout contained unrelated changes. Treat those as separate work
when assigning an approved base.

The [F5 closeout](f5-handoff.md) inventories the accepted staged snapshot,
verification, and remaining work. The briefs below retain the original scope.

## Objectives and scope

Reduce the source, historical notes and cross-module investigation needed to
make a correct change. Give each operation, mutable state and compatibility
rule a discoverable owner. Make control flow and effect ordering easy to
review. Preserve observable product behavior, including error paths.

The programme covers the desktop, native code, tests, delivery tooling,
documentation and static site. Treat the legacy implementation as a
compatibility/reference surface and inventory its consumers before changing it.
Use the completed editor, automation store and intake extractions, mailbox
submodules and shared WebKit harness as starting points. A large file is a
discovery signal. Split it at a responsibility or lifecycle boundary when
that makes common tasks cheaper to understand.

## Sequence for approval

| Stage | Independently reviewable briefs | Start condition |
| --- | --- | --- |
| Foundation | [F1 Baseline and code map, F2 Readability pilot](foundation.md) | Programme approval |
| Automation | [A1 Dispatch, A2 Run preparation, A3 Recovery, A4 Architect queue, A5 Git authorization, A6 Delivery effects](automation.md) | F1 accepted, use F2 conventions when available |
| Desktop and services | [D1 Mail dispatch, D2 Mail effects, D3 Issue feedback, D4 Native bridge, D5 Conversations, D6 Graph and editor, D7a–b Projects and providers, D8 Shell and shared UI](desktop.md) | F1 accepted, subject to brief dependencies and file ownership |
| Tooling and closeout | [F3 Verification tooling, F4a–b Repository surfaces, F5 Documentation and acceptance](foundation.md) | F3 and F4 can fit between source batches, F5 follows accepted work |

Use the listed order for batches that touch the same owner. Independent
discovery can proceed while another batch is being implemented. The
coordinator assigns one writer per shared path and compares the touched files
before opening another implementation batch. Higher-risk changes get
independent review of state transitions and compatibility before integration.

Run A1–A4 serially on `savedPrompts.ts`. A1 owns the TypeScript mail
dispatch extraction. D2 owns native mailbox effects and folder resolution
and takes the accepted A1 checkpoint as input for any cross-layer migration.
A5–A6 and D7a can proceed beside the TypeScript work when their shared native
paths are assigned to one writer at a time.

## Required reading by assignment

Start with [desktop guidance](../../AGENTS.md), the
[architecture map](../architecture.md), [engineering rules](../stability.md),
and the latest accepted checkpoint for your brief. Read only the linked
feature contracts and fixtures needed for that brief. The earlier
[modularization handoff](../modularization.md#implementation-handoff) locates
existing extractions. The [automation efficiency index](../automation-efficiency/README.md)
points to the current delivery, Review verdict, Architect, recovery, prompt
and mail rollout records. Those records describe live capabilities that must
survive refactoring. They do not assign live changes to this programme.

## Working rules

- Start with a short caller and owner inventory. Trace GUI, file/CLI, task
  startup, restart and recovery where relevant. Identify imports that depend
  on source paths, generated schema, fixture discovery and native registration.
- Views and CLI/IPC adapters call operations. Operations own authorization,
  durable transitions and effects and use domain rules and provider adapters.
  Pure rules take facts as inputs. The application shell wires lifecycles.
  Where an existing dependency points the other way, migrate one real call
  path through the existing facade before removing it.
- Keep naming aligned with product and domain terms. Prefer explicit state
  names, guard clauses and short effect sequences that show the order of
  writes and publication. Preserve external names, storage keys, serialized
  variants and diagnostic text consumed by tools. Keep formatter-only work
  separate from moves and control-flow changes. Use established tooling first.
- Add short module notes for owner, callers and lifetime where needed. Put
  rationale and invariants beside the branch, lock, fallback or write boundary
  that relies on them. Examples include why persistence precedes notification,
  why a receipt is rechecked after a retry, and what a generation token
  protects. Keep operational history in handoffs and cross-module decisions in
  the owning document.
- Confirm obsolete paths before deletion. Search static and dynamic callers,
  versioned data, scripts, provider entry points and old workflow fixtures.
  Preserve required compatibility adapters. Give temporary bridges an owner,
  a reason and a removal condition. Record discovered bugs separately with a
  reproduction and scope any fix as an intentional behavior change.
- Keep the UI thread responsive in each extraction. List the synchronous
  storage writes, serialization and whole-buffer work on the moved path, and
  keep them out of per-event and per-tick code. After an `await`, recheck the
  queue row, definition or lease that the next effect relies on. See
  [rule 3](../stability.md#accepted-rules-for-future-edits).
- Preserve permissions, live project and account boundaries, CLI/file parity,
  data and migration compatibility, scheduling and deduplication, visual and
  keyboard behavior. Run cases against disposable repos, fake providers and
  isolated app data. Use existing fixture entry points. Add coverage only
  where an actual contract would otherwise be untested.

## Checkpoints and interruption

Floating Desktop's handoff documents an interrupted multi-area phase.
Several copies shared an older base, some changes were unwired or no longer
compiled, verification was uneven and some resume commands lived under
temporary paths. Its repository map and contract-oriented test notes are
worth adopting. For Cerberus, make each extraction compile and pass its
targeted tests before opening the next one.

After approval, use an isolated branch/worktree on the assigned base. Keep
the user's checkout and live app data out of the work. Record the approved
base SHA and existing dirty paths at intake. If existing edits are required
for the batch, have their owner land or isolate them before assigning the
base. Preserve the edits in place while that is resolved. Make one coherent
checkpoint at a time. Follow project commit authority for local checkpoint
commits. If unavailable, retain a named worktree and reproducible scoped diff
with its base recorded. Before a time or usage limit, stop at the last
verified checkpoint and record any partial work separately. Preserve that
work for review. An unfinished copy, stale-base diff or unverified checkpoint
is ineligible for integration until reviewed and checked on the current base.

Record a compact handoff in the repository per batch. Include batch ID,
status (planned, partial, verified, accepted), base and checkpoint SHA or diff
location, changed owners and paths, preserved contracts, exact commands and
outcomes, skipped checks, and the next concrete step. Record how to reproduce
the checks from tracked tools, including fixture setup. Resume from the
recorded checkpoint and reconcile intervening commits before editing. Review
and integrate each accepted diff individually through the existing workflow.
Run affected checks on the integration result as well as the branch. Delivery
and worktree cleanup follow the project's existing authority and verification
rules.

## Verification and context cost

Every code batch runs the nearest existing regression scenarios and a build
for the affected target. Use the WebKit harness for affected interactions,
including supported zoom and pane sizes, and native checks for Rust changes.
Record baseline failures, intermittent results and missing environment
coverage distinctly. Investigate failures that could be regressions and keep
functional fixes outside the refactor batch.

Use the same representative maintenance tasks before and after the rollout.
Examples include locating the retry owner, finding where GUI and CLI mail
writes converge, and modifying an editor field without reading the scheduler.
Record files and source lines opened before finding the owner and the smallest
test set that proves the change. Treat these as navigation measures. Use actual
token telemetry when available, and report it separately. A smaller file count
or shorter module alone is insufficient evidence of lower context cost.

Model recommendations describe capability and reasoning effort. Map them to
available accounts at assignment time. A general coding model at Medium
fits straightforward splits and fixtures. Use a stronger reasoning model at
High for ordering, replay, authority or cross-layer contracts. Use a small
model at Medium for bounded inventory and mechanical documentation edits that
have an objective check.


## After refactoring

The [project-scoped agent coordination proposal](../../../docs/roadmap.md#deferred-proposal--project-scoped-agent-coordination)
records the pilot lessons and the post-refactor product work.
