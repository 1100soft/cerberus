# Desktop modularization plan

The [repository-wide refactoring programme](refactoring/README.md) proposes
the next sequence for approval. The implementation handoff below records the
earlier work and remains a reference for completed extractions.

## Objective and scope

Make each capability easy to find, change, and verify through its normal entry
points. Put domain decisions and state transitions with the feature that owns
them. Share interaction primitives across features with the same semantics.
Keep provider, platform, and transport differences at their boundaries.

This is a repository-wide audit and an incremental desktop refactor proposal.
The desktop is the active application. The static website, release automation,
and legacy shell implementation have separate lifecycles. Review them for
specific duplicated contracts when changing those contracts. Keep unrelated
moves outside the refactor.

The [engineering rules](stability.md#accepted-rules-for-future-edits) and
existing product decisions govern every batch. Module names and proposed
extractions below are implementation guidance.

## Start here · Automation editing

The App and Project tabs mount the same
[SavedPromptsPanel](../src/components/SavedPromptsPanel.tsx) and
[AutomationEditDialog](../src/components/AutomationEditDialog.tsx). The panel
owns the list and graph entry points and passes a create or edit request.
The editor owns its draft, validation, focus, and save-on-navigation.
The [extraction handoff](automation-topology-handoff.md#editor-ownership-extraction)
records the callers and verification.
1. Inventory callers for creating, editing, pasting, graph endpoint editing,
   and workflow apply. Record the current save and dismiss behavior before
   extraction. Start with the shared dialog and panel as existing owners.
2. Give the editor an explicit contract for create/edit requests, scope,
   optional initial focus target, and save/cancel. Put draft initialization,
   setters, and editor validation with the editor. Keep list selection,
   ordering, logs, and graph viewport state with their respective views.
   Keep the domain's condition and output rules in
   [automationDefinition.ts](../src/lib/automationDefinition.ts).
3. Reuse shared capability rules for app and project differences. Keep form
   controls such as [AutomationOutputs](../src/components/AutomationOutputs.tsx)
   and the folder picker as sections of one editor. Use the existing save
   operation and workflow concurrency checks. Keep adapter-specific draft
   errors and import diagnostics at their respective boundaries.
4. Verify create/edit in both scopes, graph output and trigger focus including
   return focus, clipboard drafts, cancel without mutation, and equivalent
   GUI/workflow saves. Include legacy conditions and outputs, account and
   project selection, stale workflow edits, and save failure. Run
   `check-saved-prompts.py`, `check-automation-config-ui.py`, and
   `check-automation-config.mjs`.

Done when another surface can open the same editor without mounting a list
controller, and list, graph, and workflow entry points still use the same
definition rules and persistence operation. A future graph context menu or
helper integration can send a structured request to the existing owner.

## Remaining sequence

Each row is a workstream. Split it into independently verified changes and
finish migrating callers and removing superseded paths for each operation
before starting another extraction.

| Order | Observed coupling and starting points | Proposed boundary and verification |
| --- | --- | --- |
| 2 · Automation runtime | [savedPrompts.ts](../src/lib/savedPrompts.ts) owns definition persistence, pending work invalidation, dispatch, polling, recovery, workflow apply and history requests. React consumers also import its types and subscriptions. | Start with dependency-light domain types and the definition mutation boundary. Then extract event intake by source, execution/checkpoint recovery, and workflow request handling behind the existing scheduler facade. Keep one app-owned lifecycle and one invalidation owner. Preserve dispatch order, receipt/claim semantics, concurrent edits, retries, enablement and pending work across restart. Use the handoff, CI, workflow, and recovery fixtures. Keep graph derivation, layout, and cache in their existing roles. |
| 3 · Shared interaction primitives | Dialog semantics occur across the automation editor, mail move, identity and commit views. [Select](../src/components/Select.tsx), [ZoomTooltips](../src/components/ZoomTooltips.tsx), and [MailActionMenu](../src/components/MailActionMenu.tsx) already cover parts of overlay behavior. Global [styles.css](../src/styles.css) mixes shell and feature geometry. | Compare focus trapping, nested Escape, focus return, outside dismissal and zoom-aware positioning. Extract only missing shared behavior from existing implementations and migrate callers in groups. Keep feature content and menu actions local. Move feature styles alongside migrated views while preserving shared tokens and shell geometry. Verify keyboard and pointer access with nested overlays and viewport edges at 100%, 140% and 150%. Future graph and tree menus should reuse these primitives. |
| 4 · Mail and issue operations | [feedback.rs](../src-tauri/src/feedback.rs) combines credentials, transport, folder operations, receipts, polling, SMTP and tool handling. [issue_feedback.rs](../src-tauri/src/issue_feedback.rs) has its own scoping and operations. [feedbackFolderPaths.ts](../src/lib/feedbackFolderPaths.ts) already resolves mailbox paths used by automation. | Separate mail settings/connection, folders, message operations, and automation polling/receipts behind current commands. Route GUI and CLI requests to the same scoped operations wherever semantics match. Keep IMAP UID validity, sender authorization, issue-label scoping and write replay policy at their owners. Share request plumbing only after comparing the contracts. Reuse the folder resolver and tree in additional folder pickers. Verify partial batches, retries, current legacy paths and mailbox isolation with mail, folder, and issue fixtures. |
| 5 · Conversations and accounts | [AgentComposer](../src/components/AgentComposer.tsx) serves project chat and Architect. [CerberusAgentPanel](../src/components/CerberusAgentPanel.tsx) already shares controls and message rendering but owns separate conversation state and transport. [CodexHistory](../src/components/CodexHistory.tsx) handles provider history, app chats, automation runs and scroll restoration. | Reuse presentation and interaction behavior where compatible, starting with input, scroll/restore and transcript actions. Expose account choice and capabilities through existing account resolvers. Keep provider history, writable sessions and app-level recovery distinct where their rules differ. Verify session ID, account binding, read-only providers, interrupted recovery, navigation, and stale history. Future provider adapters and helper conversations reuse the controls and supported operations. |
| 6 · Async reads, shell and native adapters | [PageSnapshots](../src/lib/pageSnapshots.ts) and [coalescedRefresh](../src/lib/coalescedRefresh.ts) already coexist with specialized mailbox and conversation caches. [App.tsx](../src/App.tsx) wires shell selection and feature lifecycles. [api.ts](../src/lib/api.ts) and [lib.rs](../src-tauri/src/lib.rs) collect bridge calls across domains. | Compare invalidation, ownership and eviction per caller. Reuse the snapshot or refresh primitive where equivalent. Preserve provider-aware conversation merges and worker-owned persistent graph builds. Move feature wiring toward feature entry points while keeping one shell selection owner. Group thin bridge handlers by domain, retaining command names, payloads and native checks. Verify stale reads, hidden-page lifecycle, native worker dispatch and builds. |
| 7 · Verification tooling | The WebKit scripts repeat application loading, result polling and timeout plumbing. Production checks already cover dropdowns and styles. | Extract common harness setup as affected fixtures are updated. Keep scenario assertions close to the features. Preserve standalone invocation and CI reporting. Add targeted boundary checks when extracting a real owner, such as a prohibition on importing a page controller from its shared editor. |

For a future MCP or attached helper, adapt the supported CLI or file
operations with the same scope and permission checks. An in-app projection
such as the graph needs no separate export unless an off-app operation
requires it. The [topology decision](automation-topology.md) defines that
boundary.

## Failure modes and explicit implementation guidelines

| Failure mode | Required implementation practice |
| --- | --- |
| A new surface gets a narrower copy of a current feature. | Before coding, name the current owner and list the entry points and behaviors the new surface needs. Extend that owner or extract the common operation first. Route both old and new callers through it in the same change. A distinct implementation requires the documented exception in the stability rules. |
| A component is extracted but still depends on a page's entire controller. | Define what the component or operation accepts and returns. Its public contract must be independent of any one page. Shared code cannot import the page that consumes it. Verify reuse through the intended second entry point. |
| Domain rules drift between surfaces. The topology review found that scheduled mailbox eligibility and condition-set filters diverged from the scheduler. | Identify the owner of every rule being moved. Reuse the predicate or structured evidence where the semantics match. Pass runtime context explicitly and test parity, including unknown state. UI hints never grant authority. |
| A shared UI appears complete but loses keyboard, zoom, focus, error or recovery behavior. | Write down applicable behavior before extraction. Include alternate entry points in acceptance checks. Follow desktop control conventions and keep provider differences and accessibility behavior covered. |
| A refactor changes persistence or runtime behavior by accident. | Separate moves from policy changes. Preserve IDs, schemas, command contracts, ordering, retries, partial failure and invalidation. Test through normal entry points. Ask for agreement if a contract actually needs to change. |
| A new abstraction or cache grows without a second use or clear lifecycle. | Name the concrete callers, lifecycle owner, keys, bounds, and invalidation rules as applicable. Prefer extending an existing primitive. Preserve specialized behavior when a shared primitive cannot provide it. Benchmark changes justified by performance. |

## Batch completion

Before editing, record the affected owner, caller list, preserved contracts
and checks in the implementation handoff. Keep the existing public facade
during extraction where it reduces migration risk. Each temporary adapter
needs a removal condition. Run the affected fixtures and the production
build, and run Rust tests when native behavior changes. For view changes use
the supported viewport and zoom checks. Record any unrun checks and why.
A batch is complete when its callers use the intended owner and the relevant
contracts pass through their normal entry points.

## Implementation handoff

### Automation runtime

`savedPrompts.ts` currently owns definition and execution snapshot writes for
editor saves, workflow replacement, reconciliation, and run checkpoints.
Move the snapshot lifecycle into the definition store. Keep the scheduler's
pending-event and CI receipt invalidation at its current owner and invoke it
after a successful definition write, before notifying subscribers. Keep the
public scheduler facade for existing callers. The workflow request adapter
continues to use the same validated replacement operation. Verify with the
automation configuration, maintenance, saved-prompts and action fixtures.


Commit intake owns worktree ref baselines, observation serialization, and
reflog filtering. File watching and CLI rechecks use the same ref interpretation.
The scheduler still owns condition matching and pending dispatch. Recovery
scans belong with their persisted run checkpoints, while the scheduler owns
active leases, blocked entries, and the published execution state. Workflow
and history inbox adapters own request claiming and acknowledgements, then
call the existing workflow replacement and exact-run operations.

Hosted polling owns its request limits and provider backoff. The scheduler
owns event eligibility, dispatch, and run finalization. Active execution
contexts and their subscribers live in the run registry.

### Dialog interactions

The mailbox move, automation settings, run and delete dialogs each implement
Escape dismissal. Move, settings, and delete also dismiss from the backdrop.
Extract these event handlers without changing each caller's busy guard or
keyboard propagation. Run keeps its existing Escape-only behavior. The nested
delete dialog keeps its keyboard isolation from the log viewer. Verify keyboard,
backdrop and zoom behavior in the automation and mailbox WebKit fixtures.

### Mail operations

`feedback.rs` owns the native command and CLI dispatch for mailbox operations.
Move folder discovery, counts, and mutations, message reads and replies, and
mail polling and receipts into mailbox submodules. The settings and connection
modules own credential snapshots, TLS and connection pool state. Keep the
shared request dispatcher. Preserve
folder permissions, UID validity, sender validation, and receipt timing.
Issue commands retain their existing shared dispatcher and project-label
authorization. Verify against the Rust mailbox and issue fixtures, including
the wire-level tests.

### Conversations and provider accounts

The raw `agent_profiles` read is duplicated in the project composer, Cerberus
panel, provider setup, Agents page and ChatGPT account store. Share concurrent
reads at the provider boundary. Each caller retains its own refresh timing,
selection normalization, and error presentation. Share end-of-transcript
geometry between Cerberus and the project reader while preserving their
distinct follow thresholds and the project's pagination and scroll memory.

### Native adapters and async reads

The Tauri shell registers mail and issue commands that already delegate to
domain dispatchers. Move those command bodies together, preserving their
registered names, arguments, validation order, and blocking-worker handoff.
The shell continues to register the commands. The account-profile read uses
one in-flight request across callers. Page snapshots and event coalescing
retain separate policies for cached reads versus arriving changes.

### Verification tooling

The automation, mailbox, and issue WebKit fixtures duplicated clipboard
isolation, window setup, result polling, and shutdown. Share their harness.
Each fixture keeps its assertions, viewport, and ephemeral-context setting.
The saved-prompts and configuration fixtures report their last stage on
timeout. The saved-prompts fixture allows 55 seconds for the longer editor
flow. Each script remains runnable directly.

### Verification results

- The production build and the automation configuration, input, maintenance,
  account, conversation, and mailbox Node checks passed.
- The WebKit automation editor, workflow, runtime actions, CI, handoff,
  repository history, identity, Email, folder organization, and issue fixtures
  passed. The saved-prompts fixture exited successfully with both the shared
  and original runners. On one passing run a WebKit subprocess reported a heap
  error during teardown.
- The Rust library suite passed with 256 tests and 6 ignored. The mailbox
  wire tests and issue scope tests ran through their existing entry points.
- The application schemas, stored keys, CLI request formats, and registered
  Tauri command names were preserved. No migrations are required.
