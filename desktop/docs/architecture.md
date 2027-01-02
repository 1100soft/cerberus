# Desktop architecture

The desktop app has a React frontend (`src/`) and Tauri commands in Rust (`src-tauri/src/`). `App.tsx` owns project selection and the Projects, Identities, Agents, Automation and Email views. The Agent pane is `components/CodexHistory.tsx`. It renders provider history, automation runs, and the project’s interactive Architect in one reader. Normal interactive Codex turns use the native runner and session-resume validation. The Architect also supports assigned Cursor and Claude CLI accounts. A provider or model switch starts a fresh provider session with bounded recent interactive history and concise cross-session decision and run references. Interactive Architect sessions stay out of the history list, which still includes automated Architect runs. The project Architect coordinates
interactive, maintenance and repair turns through a shared project lease and
a revisioned SQLite queue in the existing conversation database.
Native sessions remain bound to their execution checkout and account;
completed responses from other contexts supply bounded historical context.
The Architect reader presents the project’s interactive history across native
sessions and can reveal automated messages with their turn origin.
The critical architecture reviewer retains its independent review role.

All desktop changes follow the [accepted engineering rules and stability backlog](stability.md#accepted-rules-for-future-edits). The [repository-wide refactoring programme](refactoring/README.md) organizes staged ownership work. The [F1 handoff](refactoring/f1-handoff.md) records the assigned base and navigation baseline. The [F5 closeout](refactoring/f5-handoff.md) records the staged ownership changes, repeated navigation sample, and remaining verification. The [modularization plan](modularization.md#implementation-handoff) records earlier completed extractions. The [automation topology decision](automation-topology.md) and [automation-efficiency index](automation-efficiency/README.md) link accepted feature contracts and rollout records.

## Capability map

Use the owner and entry point to start a change, then follow its state/effect boundary and fixture. The linked feature records contain detailed contracts.

| Capability | Primary owner and normal entry point | State or effect boundary | Nearest existing regression fixture |
| --- | --- | --- | --- |
| App shell and shared UI | `src/App.tsx` routes pages. `components/Select.tsx` and `components/ZoomTooltips.tsx` own shared zoom-aware controls and root-style observation. `src/lib/api.ts` calls commands registered by `src-tauri/src/lib.rs`. `db/mod.rs` owns the native project database. | React owns current page, project selection, and view lifetime. SQLite and app-data state persist native records. Blocking commands dispatch off the UI thread. | `scripts/check-viewport.py`. The build also runs `check-dropdowns.mjs` and `check-styles.mjs`. |
| Projects and Git | `components/RepositoryCard.tsx` and `lib/repositories.ts` enter native `repository_creation.rs`, `branch_listing.rs`, and `branch_sync.rs`. Branch sync uses `branch_listing::checkout_for_branch` to locate the branch checkout. | Project metadata and assignments use app-data SQLite. Git refs and worktrees change only in native operations. | `scripts/check-repositories.mjs`, `scripts/check-repository-creation.py`, `scripts/check-branch-sync.py`. |
| Identities and providers | `components/IdentitiesPanel.tsx` enters `lib/externalIdentities.ts`. Native adapters include `github_credentials.rs`, `agents.rs`, and provider modules such as `codex.rs`, where `AppServerTransport` owns the app-server process and message transport. | Project/account bindings and provider settings are local. Credentials stay in the OS credential store. Provider access is opt-in. | `scripts/check-identity-auth.py`; `scripts/check-chatgpt-capabilities.mjs`; native `codex::` tests. |
| Provider conversations | `components/CodexHistory.tsx` reads through `lib/conversationCache.ts` and shares scroll positioning with `components/CerberusAgentPanel.tsx` through `lib/conversationScroll.ts`. Native history adapters feed `conversation_store.rs`; `project_checkouts.rs` decides which folders' conversations belong to a project. | Provider-owned transcripts stay with each provider. App-owned conversation records use the native conversation store. | `scripts/check-chat.mjs`; `scripts/check-history-refresh.py`. |
| Interactive Architect | `components/ArchitectConversation.tsx` and `CerberusAgentPanel.tsx` enter `lib/architectQueue.ts` and `lib/agentChats.ts`. Native `agent_sessions.rs` and `conversation_store.rs` own provider session validation and durable history. | A revisioned SQLite queue and project lease coordinate turns. Each provider session stays tied to its account and checkout. | `scripts/check-conversation-recovery.mjs`; `scripts/check-architect-ui.py`. |
| Agent coordination | The `--cerberus-checkpoint` command and the `publish_handoff` command enter native `coordination.rs`. Reviewer and coordinator roles are ordinary automations. Plan roles have `scope: "plan"`; `lib/planAutomation.ts` applies a running plan to them. After each of their runs, `finish_plan_turn` decides the next step. | Checkpoints, revisions and verdicts use app-data files under `coordination/`. `coordination/plans.rs` owns plans and `coordination/tasks.rs` owns their tasks, assignments and checks; `lib/plans.ts` caches the running ones. `handoffs.rs` carries each step. A verdict grants no delivery authority. See [Agent coordination](coordination.md). | `cargo test coordination` in `src-tauri`; `scripts/check-automation-config.mjs`; `scripts/check-plans.py`. |
| Automation definitions and editor | List and graph entry points in `components/SavedPromptsPanel.tsx` open `components/AutomationEditDialog.tsx` (field state, validation and Save). `components/AutomationOutputs.tsx` owns the output rows and their editor hook. `lib/automationDefinition.ts` supplies pure rules and `lib/automationStore.ts` persists definitions. Native `workflow_config.rs` serves the file-based workspace. | Definitions and execution snapshots have separate localStorage keys. File proposals are revision-checked before Apply. | `scripts/check-saved-prompts.py`; `scripts/check-automation-config.mjs`; `scripts/check-automation-config-ui.py`. |
| Automation runtime and recovery | `lib/automationRecovery.ts` owns retry eligibility, including interruption/session and deferred-account predicates. `lib/savedPrompts.ts` owns scheduling and dispatch, including `resumeInterruptedAutomations`. `lib/automationCheckpointRecovery.ts` reconciles saved checkpoints. | Native `automation_logs.rs` stores durable run snapshots, retries, and receipts. Uncertain external effects remain inspectable. | `scripts/check-automation-recovery.mjs`; `scripts/check-automation-actions.py`. |
| Scheduled Architect | `lib/savedPrompts.ts` registers the dispatcher in `lib/architectAutomationDispatch.ts`, which revalidates queued work before and after claiming its handoff. `lib/architectQueue.ts` prepares and enqueues scheduled turns, `lib/automationAccounts.ts` resolves the queued account, and `lib/agentChats.ts` prepares the session transition and records outcomes. | Queue items pin the workflow revision, handoff, account and checkout. The project lease and provider effects stay with the session lifecycle. | `scripts/check-architect-dispatch.mjs`, `scripts/check-automation-contracts.py`, `scripts/check-handoffs.py`, `scripts/check-native-delivery-dispatch.py`. |
| Automation run preparation | `automationInputs.ts` resolves typed manual inputs, `automationRuns.ts` owns attempt identity and active contexts, `automationAccounts.ts` resolves provider assignments, and `automationRunPreparation.ts` builds project targets, log and retry snapshots, initial checkout context and shell environment. `savedPrompts.ts` owns live reads and dispatch. | The active attempt is published before async preparation; prepared and dispatching checkpoints precede external effects. | `scripts/check-automation-inputs.mjs`; `scripts/check-automation-actions.py`; `scripts/check-handoffs.py`. |
| Handoffs and delivery | `lib/savedPrompts.ts` orchestrates native verdict validation through `handoffs.rs` and delivery through `native_delivery.rs`. `lib/architectureWorkflow.ts` selects the Review approval route. Native `native_delivery/staged_approval.rs` verifies staged approval and child evidence, and `native_delivery/reconciliation.rs` records merge preparation and prepares the correction candidate for Review. | Native operations enforce exact project, branch, commit and destination bindings, using `commit_provenance.rs` for commit evidence. The top-level delivery owner controls ref mutation, receipts, fallback and release continuation. | `scripts/check-handoffs.py`; `scripts/check-native-delivery-dispatch.py`. |
| Email | `components/EmailPage.tsx` enters `lib/feedback.ts` and native `feedback_commands.rs`. The scoped CLI enters `feedback::requests::cli_main` through the `feedback.rs` facade. Both dispatch through `feedback/requests.rs`. `lib/automationMailDispatch.ts` owns arrival selection and manual Inbox coordination under the scheduler. | GUI and CLI requests converge at `execute_scoped`. It binds the project ID and validates CLI role policy via `feedback/policy.rs` before mailbox access. `feedback/effects.rs` owns message move and effect receipts. Configuration is project-local and credentials use the OS store. | `scripts/check-feedback.py`; `cd src-tauri && cargo test feedback:: -- --test-threads=1`. |
| Issue feedback | `components/IssueFeedbackPage.tsx` enters `lib/issueFeedback.ts` and native `commands/issue_feedback.rs`. The native UI and CLI converge on `issue_feedback::execute`, implemented in `issue_feedback/operations.rs`. | Native `issue_feedback.rs` owns project/repository/label resolution and migration. Scoped operations enforce access and persist retry receipts. | `scripts/check-issue-feedback.py`; native tests can be selected with `cargo test issue_feedback::`. |
| Activity and alerts | `components/NotificationCenter.tsx` enters `lib/automationNotifications.ts`; `components/EmailPage.tsx` reads `lib/itemActivity.ts` and native `item_activity.rs`; `agent_activity_watcher.rs` publishes provider activity. | Durable automation errors and activity records are distinct from transient provider-running state and UI badges. | `scripts/check-activity-logs.mjs`; `scripts/check-notification-help.py`; `scripts/check-conversation-activity.mjs`. |
| Scripts | `components/ScriptRun.tsx` and automation jobs enter `script_runtime.rs` and `shell_automation.rs`; output is recorded through `automation_logs.rs`. | Processes run with the selected project/run context; output and handoff records belong to the automation log boundary. | `scripts/check-script-runtimes.py`; `scripts/check-automation-actions.py`. |
| Static site and retained legacy surface | `website/index.html`, `website/script.js`, and `website/styles.css`; `legacy/README.md` identifies the earlier shell. | Static assets have no desktop runtime state; check legacy consumers before proposing removal. | No maintained site regression fixture is present. |

Accepted and rollout records: [automation topology](automation-topology.md), [delivery contract](automation-efficiency/01-delivery-handoff.md), [recovery contract](automation-efficiency/03-implementation.md), and [mail role and replay acceptance](automation-efficiency/05-email-review.md#follow-up-acceptance-and-live-integration). The [refactoring programme](refactoring/README.md) organizes the ownership briefs and links their checkpoint records.

## TypeScript definition conventions

`lib/automationDefinition.ts` contains pure rules shared by the workflow
configuration parser and editor, topology, scheduler, handoff routing, and
email precedence. Keep persisted field and enum names, exported helpers, and
user-facing validation text stable when changing those rules.

- Name sets after their contents (`supportedTriggers`) and booleans after the
  fact they establish (`hasOneFeedbackCondition`). In validators, replace
  ambiguous `value` or `part` names with the specific definition or pattern
  being checked.
- Use guard clauses for independent rejection cases. Expand nested policy
  conditions into named checks or explicit branches while keeping validation
  order and each existing error string beside its rejecting branch.
- Add a short comment when compatibility, ordering, or duplicate handling is
  non-obvious. State what the branch preserves; do not narrate an ordinary
  expression.
- Keep this module's two-space indentation and spaced TypeScript syntax. The
  repository has no configured TypeScript formatter or linter; `npm run build`
  runs dropdown/style checks, `tsc`, and Vite. Rust has `cargo fmt`/rustfmt,
  while Python scripts are run directly and have no repository formatter
  configuration. Do not add a formatter configuration until a scoped,
  repeatable result is demonstrated.

The shared response renderer extends `react-markdown` with GitHub-flavored
Markdown and a parse-and-sanitize pipeline for agent HTML. Parsing HTML as
Markdown text exposed literal tags, and rendering raw HTML would bypass the
existing React rendering and search highlighting. The plugins keep formatting,
sanitization, and search in one tree. Runtime dependencies and their transitive
versions are locked together. Remote images remain text placeholders.


## Data flow

1. Rust lists local projects from SQLite and discovers hosted repositories through the GitHub and Azure DevOps adapters. `lib/repositories.ts` merges these into the visible project list.
2. `components/RepositoryCard.tsx` renders project status, a warning when an assigned account needs attention, and available agent activity. Local app-run status comes from `lib/agentChats.ts`; loaded provider status comes from `lib/conversationCache.ts`.
3. `components/CodexHistory.tsx` requests only enabled providers. `lib/conversationCache.ts` caches thread lists and messages, deduplicates requests, and refreshes the selected project on focus and a timer. `lib/conversationDisplay.ts` folds consecutive assistant updates under one final response; `components/AgentActivity.tsx` opens all updates with one disclosure.
4. `components/IdentitiesPanel.tsx` renders connected hosting and agent identity cards. `components/IdentitySignIn.tsx` is the single sign-in control used there and in the Agent header. Account initials are chosen and persisted by `lib/identityInitials.ts`, with the editor in `components/IdentityCard.tsx`.
5. UI colors should refer to `src/palette.css`. Dropdowns must use `components/Select.tsx` as specified in `AGENTS.md`.
6. `lib/automationStore.ts` stores automation definitions. `lib/savedPrompts.ts` checks due triggers while the app is running. Agent jobs start new in-app conversations per selected project. Shell jobs run scripts through `shell_automation.rs`. Older fixed Git jobs remain runnable, and exact-session jobs are disabled migration candidates. See [automation](saved-prompts.md) for recovery behavior.

Conversation storage is read in bounded pages, newest first. A finished run's raw
provider stream (`activity`) stays in the native store: pages and direct reads send
it empty with `activityStored`, and saving such a record keeps the stored text. Run
log listings reuse parsed summaries until a log file changes. The Projects pane
also resolves missing conversations by ID from the selected project's automation
history. Stored transcript delivery and provider visibility are independent.
Running automation log checkpoints preserve routing metadata in the same cache
and write queue as streamed progress, so downstream actions can read the
verified destination while the originating agent is still running.

## Automation topology

The agreed design derives a project-scoped graph from saved automation definitions and shows it alongside the global automation list. Both panes share the definition editor. See the [Automation topology decision](automation-topology.md) for derivation rules, rollout proposals, and verification.

## Organizing provider actions

Use the shared **Add identity** menu for connection actions. Keep the header
stable as providers are added. Put reconnect, disconnect, and other
account-specific actions on each identity card. Show a provider where its
account is useful. Azure DevOps belongs in the Identities menu because it
connects repository hosting. The Agent header uses the same chooser with
its agent-related actions.

## Provider capabilities

| Provider | Conversation source | Usage shown in Identity | Working state |
| --- | --- | --- | --- |
| Codex | Local Codex app-server sessions and validated rollout files | Available ChatGPT 5h/7d windows, credits, and reset times | App runs and Codex thread/rollout status |
| Cursor | Read-only editor `state.vscdb` history, plus one reused SDK bridge for local agents | Link to Cursor Spending dashboard | Editor composer activity, cleared when Cursor's completion notification arrives |
| GitHub Copilot | Read-only VS Code or Cursor Copilot Chat `chatSessions` JSONL for that folder | Premium requests only, and only when `premium_interactions.entitlementRequests` is greater than zero | App runs only |
| Claude | Local Claude Code JSONL transcripts | Link to Claude Usage settings | App runs only; the transcript reader does not report live state |

All four conversation providers are opt-in through the Agent pane. The presence of a GitHub identity does not install or authenticate the local Copilot CLI. Cursor and Claude web usage buttons open the browser's current session; the app cannot select that browser's active provider account.

## Credentials and persistence

- GitHub OAuth/CLI tokens and agent API keys use the OS credential store. Do not print or copy their values into logs, tests, or documentation.
- GitHub APIs and Copilot share `github_credentials.rs`. On Linux, new GitHub tokens use a persistent Secret Service collection named GitCerberus, rather than relying on the default collection alias. Older tokens remain readable by service/user lookup across collections. Sign-in verifies a fresh credential lookup before reporting success; disconnect removes matching tokens. Storage-access failures and missing tokens have distinct messages. macOS and Windows retain their native credential-store entries.
- Project metadata and assignments are in the app-data SQLite database or provider-specific app-data settings.
- ChatGPT subscription identities use account-specific Codex homes and provider-managed credentials.
- UI preferences, initials, provider checkboxes, selected models, and local chat metadata use localStorage. Provider transcripts remain in their own local storage.
- The Rust adapters are `codex.rs`, `cursor.rs`, `cursor_editor.rs`, `copilot.rs`, and `claude_history.rs`. Tauri command routing and external URL allowlisting are in `lib.rs`.

## Known integration boundary

Copilot conversations are replayed from the editor's `chatSessions` JSONL (`copilot_history.rs`). They do not come from the Copilot CLI. Quota still uses the Copilot SDK in `copilot.rs`, started with the saved GitHub token and the bundled runtime. `request cancelled` during `Client::start` is a transport failure before `account.getQuota`. The Identity card shows that startup error and keeps **Open Copilot usage**. Chat and Completions quotas of 0/0 are unlimited and are not rendered. A Premium requests row appears only when `premium_interactions.entitlementRequests` is greater than zero.

GitHub's [Copilot SDK quota documentation](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing) describes `quotaSnapshots`. Do not fabricate a missing quota from a GitHub repository assignment.

Conversation order is newest change first. Codex rollout files also move when settings are rewritten; `conversation_updated_at` uses the last message or task boundary so that rewrite does not sort an idle conversation above a later one. Cursor editor times and Codex times may be seconds or milliseconds; `updatedMillis` compares both as milliseconds.

Claude Code transcripts are append-only and can reach tens of megabytes. `claude_history.rs` keeps its position in each one and reads only what was added, and the same pass tells whether the last turn is still open. Conversations in a linked worktree carry `linkedCheckout`: they show as working, but `projectFolderWorking` leaves them out so they do not hold automations that need the project folder.

The working spinner uses the provider color in the Agent pane (`--provider-codex`, `--provider-cursor`, `--provider-copilot`, `--provider-claude`) and the app accent (`--accent-codex`) on the project row. On Linux, `cursor_notifications.rs` watches the session bus for Cursor's completion notification (`Done • …`, `Agent complete`, or `Cloud agent complete`). That event clears the spinner immediately. The composer database can otherwise keep an unfinished checkpoint for up to three minutes after the task ends.


Email uses one IMAP/SMTP mailbox per project. The provider web UI owns account
administration; Cerberus prioritizes shared folder structures and automation
rules across projects. The `feedback.rs` facade exposes server-backed
operations and scoped agent tools from the native request owner.
`sender_sync.rs` handles supported provider identity APIs. Mail content stays
on the server, while configuration and reference-only automation context
remain local. See [Email](email.md) for synchronization and client limits.


## Project navigation snapshots

The Projects overview remains in App state across sidebar navigation. Commit
history, branch listings and repository activity additionally retain bounded,
session-only snapshots so returning to a page paints known data immediately and
revalidates in the background. Pending reads are shared across remounts. Explicit
history refresh supersedes an older read; late results cannot overwrite it, and
failed reads do not erase the last successful snapshot. Snapshots are keyed by
project and (for commits) branch, never stored as another copy of credentials or
message bodies. Commit snapshots keep the first 50 entries, with up to 40 branch
keys; branch/activity caches keep up to 32 project keys each. Existing Git-change,
focus, polling and log-deletion refresh paths remain active.

Native repository refresh/import scans and branch enumeration execute on blocking
workers instead of the Tauri UI thread, keeping navigation responsive while Git
runs. Repository import preserves the same result and validation semantics.

### Retained Projects and Email views

Projects remains mounted while hidden; Email mounts on its first visit and then
remains mounted. This preserves expensive rendered conversation/message content,
folder expansion, scroll, mailbox selection and unsaved reply text. Layout rules
match the active wrapper only, so a cached hidden page cannot change another
page's geometry. Hidden Projects shortcuts, conversation subscriptions and
provider/activity polling are suspended. Returning triggers background
revalidation without clearing the retained reader/draft or disabling cached mail
interactions. Folder discovery and message listing start independently; sender
identity-only refreshes do not reload the message list.

Mail folder lists retain up to 100 metadata-only rows for each of 32 folder keys.
Recently opened message snapshots retain up to 12 messages, each below two
million characters including inline-image data. Both caches are session-only,
keyed by project/folder/UID validity, and invalidated by mailbox configuration,
mail or folder mutations. Configuration reads coalesce and reuse a 30-second
snapshot; folder count overviews coalesce and reuse a 60-second snapshot. Explicit
refresh bypasses overview reuse. Invalidated in-flight reads cannot repopulate
stale snapshots. Mail bodies are never added to localStorage or a local mail DB.

The shell subscribes to agent running presence rather than every transcript
change, and heavy views are memoized. Streaming chat fallback serialization is
batched and scheduled for idle time; full native conversation persistence keeps
its existing asynchronous path, and completion/page exit flush recovery content.
Repository list reads, mailbox configuration reads, Git actions, GitHub OAuth,
CLI credential probes and account assignment now use native blocking workers
rather than the UI dispatch thread. Concurrent project-list reads are shared;
post-mutation reads still request fresh data. See the responsiveness/caching rule
in AGENTS.md when adding future commands or views.
