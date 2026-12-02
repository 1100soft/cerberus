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
   workers, including blocking setup before a call. Keep rendering free of
   synchronous I/O. For new or changed polling, caches, and queues, define keys,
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
