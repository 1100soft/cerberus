# Desktop engineering rules and stability backlog

## Accepted rules for future edits

1. **Give each rule and state transition one owner.** Locate the current owner
   before changing behavior. Route shared domain decisions through that owner
   from the UI, import, CLI, and background paths that need them. Adapters
   translate input and output, shared rules decide what is valid, and the
   operation that executes a side effect enforces permissions and live scope.
   Cached data and UI hints cannot grant eligibility or authorize actions.
2. **Preserve contracts.** Treat persisted data, workflow files, CLI and IPC
   contracts, and observable behavior as compatibility surfaces. Preserve them
   unless a behavior change is agreed. When changing durable state, define
   ordering, partial failure, retries, and concurrent edits. Report success at
   the operation's durability boundary. Test upgrades from existing data when
   changing its format.
3. **Bound work and give it a lifecycle owner.** Move blocking native work to
   workers, including blocking setup before a call. Tauri runs a synchronous
   command on the UI thread. `npm run check:native-commands` runs in every
   build and rejects new ones. Its short exception list is for commands that
   only touch memory. Keep rendering free of
   synchronous I/O and CPU-intensive non-UI work. Run graph ranking and routing
   in a Web Worker. Streaming handlers must do work proportional to the new
   data, and only for the run that changed. Batch the state changes of one
   transition, since each store update can write browser storage
   synchronously. For new or changed polling, caches, and queues, define keys,
   bounds, invalidation, and stale-result handling. Coalesce equivalent reads
   and suspend hidden view work. App-owned scheduling and recovery keep their
   existing lifecycle.
4. **Keep architectural changes proportional.** Extend an existing primitive
   when its semantics fit. Keep provider-specific behavior at its boundary.
   Before introducing a dependency, parallel implementation, new state owner,
   or storage layer, record the concrete constraint, the existing option
   considered, and the maintenance and compatibility costs. Keep unrelated
   architecture changes outside the feature.
5. **Verify the affected contracts through their normal entry points.** Use
   the existing test harness. For shared rules, check caller parity. For
   asynchronous changes, cover stale responses and failed operations. For work
   justified by performance, capture a representative baseline and compare the
   same workload after the change. Report any checks that could not run.

### Exceptions and future changes

A genuine difference in provider capabilities, runtime context, or measured
workload can justify a distinct path. Give it a named owner, document the
specific scope and rationale in the relevant architecture or domain document,
and verify both paths. Keep temporary compatibility paths bounded by a removal
condition. A change to an accepted contract or a departure from these rules
requires agreement before implementation. Routine implementation choices
within these boundaries belong to the implementer.

## Prioritized implementation backlog

Start with the two P1 tasks. Scope each change so it can be reviewed and
verified independently. After stabilizing definition rules, proceed with the
P2 tasks as capacity allows. The [automation topology decision](automation-topology.md)
remains scheduled separately. It depends on P1 definition unification.

### P1 · Unify automation definition rules

Start with the editor in [SavedPromptsPanel.tsx](../src/components/SavedPromptsPanel.tsx),
the workflow parser in [automationConfig.ts](../src/lib/automationConfig.ts),
and the pairing and scheduler logic in
[handoffNames.ts](../src/lib/handoffNames.ts) and
[savedPrompts.ts](../src/lib/savedPrompts.ts).

1. Characterize disagreements in validation and scope. Start with duplicate
   handoffs, shell environment-name collisions, conditional notification
   outputs, and live project membership. Identify definitions that older
   versions accepted before tightening validation.
2. Extract pure normalization, validation, and scope rules from the existing
   paths. Use them in the editor, workflow import, pairing warnings, and
   scheduler where the rules apply. Pass the project catalog to static checks
   and keep watcher readiness, manual eligibility, and account checks explicit.
3. Check handoff pairing against actual runtime conditions for
   `architecture-reviewed`, including project limits. Preserve legacy
   definitions and workflow round trips, and keep existing warnings meaningful.

Done when editor and import agree on equivalent new definitions, legacy
definitions still load, and fixtures cover explicit and live scope, project
changes, condition sets, and special handoffs. Extend
`scripts/check-automation-config.mjs` and the existing Automation and handoff
fixtures where coverage is missing.

### P1 · Move blocking automation IPC off the UI thread

Start with the synchronous handoff operations and log writes in
[src-tauri/src/lib.rs](../src-tauri/src/lib.rs). Follow the neighboring async
commands. Move repository lookups and filesystem work into the worker closure
using owned inputs. Keep the command names, arguments, results, and validation
stable.

Done when slow handoff or log I/O leaves the UI responsive and the Rust and
WebKit fixtures still cover exclusive claims, retention, published payloads,
and checkpoint ordering. Use a deliberately slow local fixture for the
responsiveness check.

### P2 · Separate definition writes from execution writes

Start with `publish`, `change`, `savePrompt`, and
`replaceAutomationConfiguration` in
[savedPrompts.ts](../src/lib/savedPrompts.ts). Compare pending-event
invalidation on editor save, import, disable, and removal. Specify the intended
effect of each mutation before sharing code. Give definitions and execution
metadata separate write paths so status churn avoids serializing every
definition. Preserve existing storage compatibility through the transition.

Done when a batch of runs demonstrates fewer full definition writes and
fixtures cover saved configuration, pending events, active runs, recovery,
failed writes, and enablement. Preserve retry inputs and event deduplication
across restart.

### P2 · Give conversation refreshes consistent ownership

Start in [conversationCache.ts](../src/lib/conversationCache.ts). Merge
provider results against current state at publication time and prevent
superseded responses from overwriting the same provider's data. Define a
capacity and eviction policy for inactive thread-list snapshots. Reuse
[PageSnapshots](../src/lib/pageSnapshots.ts) where its semantics fit.

Done when deterministic tests cover a full refresh racing a provider-only
refresh, two responses for the same provider, pagination during refresh,
provider changes, and eviction. Keep active reading position, provider opt-in,
and app-level presence behavior intact.

### P3 · Measure and narrow scheduler work

Start with `tick` and `startSavedPromptScheduler` in
[savedPrompts.ts](../src/lib/savedPrompts.ts). Measure pass cost, native IPC
volume, and handoff dispatch latency with many projects and definitions, both
idle and under a burst of events. Proceed with dispatch keyed by affected
project and event source if the measurements show repeated general passes
dominate. Retain reconciliation for missed events.

Done when the baseline and follow-up results justify the chosen path. If
dispatch changes, exercise hidden-window scheduling, composite conditions,
event ordering, missed-event recovery, and deduplication.

See [desktop operations](agent-operations.md) for verification commands and
[desktop guidance](../AGENTS.md) for the native viewport and dev server rules.

## Maintenance backlog

- [2026-12-30 · Floating Desktop delivery and Review failures](maintenance/delivery-review-incident-2026-12-30.md).
  Deferred code fixes for native publication authorization, cumulative Review
  and verdict validation, and explicit CLI rechecks. Resume after the active
  refactoring programme completes.

## Implementation notes

The P1–P3 stability work is implemented. The [architect handoff](automation-topology-handoff.md)
describes how the separately scheduled topology work can reuse it.

### Definitions and execution

The editor and workflow importer share handoff naming, output, flag, branch,
and condition-set rules. New outputs use lowercase names with unique shell
environment variables. Older imports could contain duplicate outputs, shell
variable collisions, or conditional notification outputs. An unchanged legacy
output list keeps its original spelling and behavior when an unrelated field
changes. Pairing expands live
project scope against the local catalog and accounts for the approval outputs,
project restrictions, and flags of generated architecture handoffs. Watcher
readiness, mailbox access, and account eligibility are checked when scheduling
or starting runs.

The definition array remains at `gitcerberus.savedPrompts.v1`. A definition
save includes a complete execution snapshot and a new write marker. Later
status updates write only the affected automation's execution fields. On
restart, a status record applies only to the definition snapshot with the
same marker. Legacy arrays load directly, and writes that fail before
persistence leave the published state and queues intact.

An editor save, a definition change through import, disablement, and removal
discard prospective condition, debounce, commit, and CI work for the affected
automation after the definition is saved. Reordering and execution updates
retain pending work. Disablement and edits retain CI deduplication receipts,
and removal drops them. Active runs keep their existing execution context
and checkpointed retry inputs.

### Conversation snapshots

Thread-list responses publish against the current snapshot by provider. A
newer provider request supersedes an older response for that provider.
Pagination shares equivalent in-flight reads and merges against the current
cursor. Explicit refresh after a thread mutation supersedes older refreshes
and in-flight pagination. The cache retains the 32 most recently used
settled, inactive snapshots. Mounted views, in-flight refreshes, and
snapshots with running conversations remain available to the relevant view
or presence reconciliation.

### Scheduler measurement

Run `xvfb-run -a /usr/bin/python3 desktop/scripts/check-handoffs.py --benchmark`
with the project dev server on port 3000. The isolated WebKit fixture uses
36 consumers across 30 local projects, 12 handoff names, and a simulated
delay on each bridge call. The external burst makes five payloads available
at once, with three eligible consumers per payload.

| Workload | Measure | Baseline | Follow-up |
| --- | --- | ---: | ---: |
| Idle pass | Wall time | 8.88 s | 2.83 s |
| Idle pass | Catalog reads / handoff probes | 36 / 1,080 | 1 / 360 |
| External burst | First consumer dispatch | 9.00 s | 3.06 s |
| External burst | Matching-list calls | 150 | 5 |

Both bursts consumed 15 inputs across five exclusive claims and ten forks.
The follow-up app-published burst dispatched its first consumer in 73 ms
and made about ten probes including the drain check. The app queues handoff
wakeups by project and name, coalesces equivalent reads within each pass,
and falls back to full reconciliation on queue overflow. Periodic
reconciliation also picks up disk publications without app wakeups,
including while the window is hidden. These timings describe the delayed
fixture, and bridge counts measure the calls the scheduler would issue to
native IPC.

The production build, JavaScript regression checks, and WebKit automation
fixtures passed. The Rust suite passed 256 tests, including a Linux fixture
that holds a handoff settings read open while the async runtime continues
to respond. Five Rust tests were ignored.
