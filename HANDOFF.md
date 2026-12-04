# GitCerberus handoff — 2026-10-07

## First read

- Repository: `/home/eh930/project/apps/cerberus`; branch `wip`.
- This document includes the automation triggers, live logs, provider permissions, credentials, model catalog, copy controls, and worktree-aware Git operations checkpoint below. Review current Git status before continuing; repository state is authoritative.
- Current docs: [README](README.md), [documentation index](docs/README.md), [desktop architecture](desktop/docs/architecture.md), [desktop operations](desktop/docs/agent-operations.md), and [UI conventions](desktop/AGENTS.md).
- The 2026-09-27 handoff is in [docs/archive/HANDOFF-2026-09-27.md](docs/archive/HANDOFF-2026-09-27.md). Older notes remain in `docs/archive/HANDOFF-previous.md`.

## Product direction

The app is a repository-first viewer. The Agent pane lists Codex, Cursor, Copilot, and Claude conversations when each provider is enabled and offers editor handoff. Identity owns account connection and usage. `AgentsPanel` owns provider setup. Legacy composer and runner files still exist and are not shown in the Agent pane.

| Area | Files |
| --- | --- |
| Repository list and working mark | `desktop/src/App.tsx`, `components/RepositoryCard.tsx` |
| Conversations | `components/CodexHistory.tsx`, `lib/conversationCache.ts` |
| Identity and premium quota | `components/IdentitiesPanel.tsx`, `components/CopilotQuota.tsx` |
| Codex order | `desktop/src-tauri/src/codex.rs` (`conversation_updated_at`) |
| Cursor history and one reused bridge | `cursor_editor.rs`, `cursor.rs` |
| Cursor completion notification | `cursor_notifications.rs` |
| Copilot editor chats | `copilot_history.rs` |
| Copilot quota startup | `copilot.rs` |

## This session

- The working spinner in the Agent pane uses that conversation's provider color. The repository row uses the app accent, `--accent-codex`.
- Cursor's system notification for a finished agent (`Done • …`, `Agent complete`, or `Cloud agent complete`) is watched on the Linux session bus. The event `cursor-agent-settled` clears the spinner without waiting for the next poll. A checkpoint more than five seconds after that notification is treated as a new run. The composer database can otherwise keep an unfinished checkpoint for up to three minutes.
- Codex conversation order uses the last message or task boundary. A later `thread_settings_applied` rewrite was sorting idle conversations above newer work. `updatedMillis` still compares second and millisecond timestamps as milliseconds.
- Copilot usage stays on the Identity card. Only a finite Premium requests budget is shown. Copilot chats are read from the editor's `chatSessions` JSONL for that folder.
- Listing Cursor agents used to start a bridge on every refresh and kill only the shell wrapper, leaving the Node process behind. The app now launches Node directly, keeps one bridge, and asks the kernel to stop it when the app exits. About a thousand leftover bridge processes were stopped during this session.

## Verification

Passed for this checkpoint: `cargo test` (81 passed, 3 live/provider tests ignored), `npm run build`, and the WebKit viewport, card reorder, handoff, and Automation UI scripts. `cargo fmt --check` still reports large formatting differences across pre-existing compact Rust sources, so the checkpoint preserves the repository's current Rust style. Production bundle size warnings remain.

## Constraints that still apply

- Conversation providers are opt-in. Installers show the command plan and wait for in-app approval. No privilege elevation and no paid inference as a diagnostic.
- Use `src/components/Select.tsx` for dropdowns.
- Cursor editor state and Copilot chat files are read-only.
- A connected GitHub identity is enough for Copilot. Do not demand another sign-in, and do not point the SDK at a random `copilot` binary.
- UI tests expect four agent cards, Codex and Cursor setup copy, and Copilot/Claude conversation checkboxes that start unchecked. Do not auto-enable Copilot because a GitHub identity exists.

## Automation (current)

See [automation documentation](desktop/docs/saved-prompts.md). The Automation page creates and edits named Agent and Shell jobs. Manual jobs choose a repository at run time; interval and file-change jobs select one, several, or all linked local repositories. File-change and changed-line threshold conditions receive immediate native filesystem notifications, excluding `.git`, wait for a configurable debounce (default 300 seconds), and check active Codex/Cursor and in-app conversations before running. `desktop/src-tauri/src/repository_watcher.rs` owns the native watchers and emits events; `desktop/src-tauri/src/repository_changes.rs` counts added and deleted lines against `HEAD` (including untracked files) for repository cards and threshold checks; `desktop/src/lib/savedPrompts.ts` holds pending changes and schedules runs. The scheduler exists only while the app is running. Repository, Automation, and Identity cards share whole-card drag reordering (`desktop/src/lib/cardReorder.ts`) with visible before/after indicators. Repository order persists in the database, while Automation and Identity order persist in localStorage. Conversation history stays ordered by latest activity.

Shell runs open a read-only live terminal and stream stdout/stderr through a Tauri channel. Every executed repository gets a JSON log in the app data directory under `automation-logs/<automation-id>/<repository-id>/<run-id>.json`. Agent logs include the final response and available activity. The unified detail dialog lists and reads files through `desktop/src-tauri/src/automation_logs.rs`; it highlights shell commands and agent code blocks. UI and output listeners live in `desktop/src/components/AutomationLogDialog.tsx` and `desktop/src/lib/automationOutput.ts`. `desktop/scripts/check-saved-prompts.py` exercises save/edit, live terminal, log viewing, and file debounce in WebKit. Rust tests cover file changes, log path scoping, and shell output streams. The full Rust suite passed during this checkpoint.

## Latest automation and repository UI work

Repository cards are draggable across their full surface, including when a different sort is active; a drop changes to manual order. Repository changed-line counts are fetched in one batch and unchanged repository snapshots do not trigger React updates. The Automation page now supports a commit trigger with branch patterns and optional exclusions and Notification jobs. The in-app notification center stores recent run start, completion, failure, and custom notification events locally. Repository cards show an automation activity indicator while a job targets them. See `desktop/docs/saved-prompts.md` for trigger behavior.

Automation and Identity cards now drag from their full surface. Clicking an Automation card opens one detail dialog with equal script/prompt and log panes; live stderr is highlighted inline. Triggered custom notifications include the repository name. UI fixtures: `/usr/bin/python3 desktop/scripts/check-card-reorder.py`, `/usr/bin/python3 desktop/scripts/check-saved-prompts.py`, and `/usr/bin/python3 desktop/scripts/check-viewport.py`.

## Handoff automations

The Automation dialog now has a Handoff condition with one incoming name and an Emit field for outgoing names. The runner keeps the saved user prompt unchanged and prepends exact file instructions only to the dispatched agent prompt. Shell jobs use handoff environment variables. Native queue operations live in `desktop/src-tauri/src/handoffs.rs`: per-repository Git metadata storage, unique run files, atomic claim by rename, cleanup after the triggered run, and 30-minute cleanup of interrupted claims without replay. The scheduler in `desktop/src/lib/savedPrompts.ts` checks pending handoffs every two seconds while running. Tests: `cargo test --lib handoffs::tests` in `desktop/src-tauri`, and `/usr/bin/python3 desktop/scripts/check-handoffs.py` with Vite on port 3000. See `desktop/docs/saved-prompts.md` for lifecycle details.

The Handoff name controls now share searchable suggestions from currently configured trigger and emission names. Emit is below the action field. The Automation page warns about unmatched names per repository. The handoff help popover explains that prompts may refer to the payload as “the handoff”; exact paths are added by the app.

## Automation follow-up — 2026-10-03

This checkpoint includes the implementation since commit `12fee19` (`Add automation workflows and checkpoint prompt`), including the new `desktop/scripts/check-ci-automation.py` fixture. Review `git status --short` before continuing. The older Automation paragraph above describes the checkpoint and is superseded by [current Automation documentation](desktop/docs/saved-prompts.md) for condition behavior.

Recent user requests added CI pass/fail, push, and pull request triggers; a branch filter for all conditions; multiple compatible conditions that must all be observed in the same repository; Idle time as an independent condition; and Codex model and reasoning effort controls. Existing one-trigger jobs still load through `automationConditions()`. New jobs save a `conditions` array. Commit, CI pass, and CI fail exclude each other. The scheduler records pending condition events per job and repository, checks branch patterns, and requires matching commit SHAs when push and CI are combined. GitHub Actions runs and repository events are polled with the assigned GitHub identity. CI run IDs/attempts and repository event IDs are remembered locally. Pending composite condition sets live in memory and reset after dispatch or editing; they do not survive an app restart. GitHub event polling is subject to GitHub's own delivery latency. Live GitHub delivery was not exercised in this follow-up; the WebKit fixtures mock it.

The Automation dialog now has the name in its header and a labeled row of removable condition chips. Adding a condition uses a compact + menu. Parameterized conditions show their current value on the chip and open a temporary modal for editing; the main form is inert until Done, Enter, or Escape closes the modal, and focus returns to the chip. The repository picker and Branch selector share the available row equally and wrap when needed. Repository scope help is concise and appears only inside the expanded picker. The branch selector defaults to `*`; it suggests branch sets from saved automations. Codex Agent automations can choose a catalog model and supported reasoning effort. Cursor, Claude, and Copilot automation runs still use their provider defaults because their app adapters do not expose catalog-backed model selection.

Implementation entry points: `desktop/src/components/SavedPromptsPanel.tsx` and `desktop/src/styles.css` for the dialog; `desktop/src/lib/savedPrompts.ts` for persistence and scheduling; `desktop/src/lib/handoffNames.ts` for combined handoff conditions; `desktop/src/lib/api.ts`, `desktop/src-tauri/src/github.rs`, and `desktop/src-tauri/src/lib.rs` for GitHub events. UI conventions are in `desktop/AGENTS.md`, especially the requirement to use `Select.tsx` for dropdowns and verify zoom behavior.

Verification completed during this follow-up: `npm run build`, `cargo check`, `/usr/bin/python3 scripts/check-ci-automation.py`, `/usr/bin/python3 scripts/check-saved-prompts.py`, `/usr/bin/python3 scripts/check-handoffs.py`, `/usr/bin/python3 scripts/check-viewport.py`, and `git diff --check`. Run the Python UI scripts from `desktop/` with Vite serving on port 3000. The viewport script passed at 900×620, 1100×700, 1720×1080, and 2200×700 across 75%, 100%, 140%, and 150% zoom. The test scripts' mocked GitHub events and agent execution do not establish live provider delivery. Normal Vite bundle-size warnings and pre-existing Rust dead-code warnings remain.

## Automation dialog refinement — 2026-10-03

Preserved the Automation follow-up above. New automation and prompt-import dialogs now start without a condition; Manual is exclusive in both the add menu and handler, hides repository and branch controls, and saves unrestricted branch scope. Draft starts hidden on create/edit, with the Draft with AI feature button toggling the pane and giving the action editor the full width while hidden. Parameter dialogs accept Enter as well as Escape and Done; an open handoff suggestion consumes its first Enter. Branch suggestions distinguish “All except” sets and restore the checkbox. Automation page height is constrained to the available main area and the list scrolls internally.

Validation: production build, saved-prompt workflow fixture (including Enter and Manual exclusivity), CI automation fixture (including exclusion suggestions and 30-card scrolling at 100/140/150% zoom), viewport fixture, and diff whitespace check. Existing bundle warnings remain. WebKitGTK occasionally printed a heap-cleanup warning after reporting a passing fixture; no assertion failure accompanied that cleanup warning.

## Automation action context and layout — 2026-10-03

Model/reasoning controls are inline with the execution agent, with a catalog refresh button and preservation of an existing saved model while loading. Agent, Shell, and Notification action text and undo histories are separate. The Draft with AI feature button sits above the editor with visible quota guidance. `InfoPopover.tsx` provides zoom-aware, viewport-constrained help with Escape/outside dismissal; handoff and shell context help use it. Notifications now keep outgoing handoff names and publish their message as each payload using a scoped create-new native write and the existing queue lifecycle.

Shell runs receive repository ID/name/path, branch/SHA, automation/run metadata, conditions, CI URL/conclusion, and existing handoff paths through `CERBERUS_` environment variables. Triggered commit, composite event, and CI branch/SHA are preserved; otherwise the native runner reads current Git state. All inherited `CERBERUS_` variables are cleared before setting the current run. Context never interpolates script text or changes the checkout.

Local model diagnosis: the saved Codex runtime was `/usr/local/bin/codex` (0.154.0), whose account catalog lacked GPT-6 Sol and GPT-6.1 Sol. The installed VS Code extension runtime is 0.160.0. At the user's request to synchronize, the existing app setting `/home/eh930/.local/share/dev.gitcerberus.app/codex-executable.txt` now points to `/home/eh930/.vscode/extensions/openai.chatgpt-26.930.31730-linux-x64/bin/linux-x86_64/codex`. This setting is outside the repository. Its live `model/list` under the Cerberus account home returned `gpt-6.1-sol`, `gpt-6-sol`, Astra, Luna, and the existing older models. No inference or installation was used. If that extension directory is later removed, update the executable in Advanced settings; explicit overrides remain authoritative. Official documentation lists GPT-6.1 Sol for both CLI and IDE, subject to account/client rollout.

Validation: build, saved-prompt UI (independent text, quota guidance, popover zoom/escape, notification handoff payload), CI UI (shell event context), handoff UI, viewport matrix, and native suite (84 passed, 3 ignored). An existing Cursor process-cleanup test failed on the first full-suite attempt, passed in isolation, and the subsequent full suite passed. WebKitGTK still occasionally prints its known heap-cleanup warning after a passing fixture. Native tests exercise literal shell context, checkout fallback, and scoped notification payload publishing.

## Checkpoint review — 2026-10-03

All pending Automation work is included in this checkpoint. Final review also restored two-second polling for handoff conditions when combined with another condition, reset all parameters and outgoing names when importing a new prompt, retained a 500-character branch-pattern field, and reset GitHub observation time when re-enabling a combined GitHub job. Notification edits no longer show the legacy conversation-target message. Desktop operations now lists the CI, handoff, and card-reorder checks.

Checkpoint validation: production build (dropdown convention, TypeScript, Vite), ChatGPT capability and conversation-display Node checks, saved-prompt/CI/handoff/card-reorder WebKit checks, the four-size viewport matrix, `cargo check`, full `cargo test -- --test-threads=1` (84 passed, 3 live tests ignored), and whitespace review. No credential-pattern matches or generated artifacts were found in the pending changes. `cargo fmt --check` does not pass: the archived HEAD baseline also fails with extensive compact-source formatting differences (267 diff sections versus 268 at this checkpoint). Existing Rust style is preserved rather than applying a repository-wide reformat. Normal bundle-size and Rust dead-code warnings remain.


## CI monitoring reliability follow-up — 2026-10-04

The user's saved monitoring notices contained “Could not reach GitHub” for Cerberus, Mountlet, 1100, and InDEx, with roughly 30-second spacing matching the old request timeout. These were monitoring transport errors, not workflow failures. The old code discarded the underlying error cause and sent an alert per repository. The exact historical transport cause cannot be reconstructed from those messages. A read-only live native diagnostic with each repository's assigned GitHub credential succeeded for all four: Cerberus/1100/InDEx returned no push-triggered workflow runs; Mountlet returned 100. No agent inference, workflow dispatch, or credential changes were used.

The native CI command now returns structured timeout/transport, authentication/access, rate-limit, server, and response errors; details preserve transport causes without request URLs. GitHub retry/reset headers are retained, and connection setup has a ten-second timeout within the existing thirty-second request timeout. Frontend polling uses four workers to check eligible repositories, keeps per-repository retry health, backs off to fifteen minutes, respects larger GitHub retry delays, and groups persistent outages into one “CI checks delayed” notice after three failures. Access failures get actionable grouped notices. These monitoring notices have message status and cannot trigger automations. Healthy repositories continue checking while another request fails or stalls. All-repository scopes still poll without a local push prerequisite, so remote/editor pushes remain detectable; non-GitHub or unassigned future repositories are skipped.

The CI WebKit fixture now tests a slow failed poll alongside a real matching failure in another repository, transient-alert suppression, grouped persistent notices, backoff, rate-limit delays, access guidance, recovery deduplication, and eligible live-scope filtering. Native tests cover error categories, retry headers, JSON error serialization, and timeout cause retention without request URLs. The opt-in `live_ci_catalog` test reads existing workflow catalogs without running automations.

Validation for this follow-up: production build (dropdown convention and TypeScript included), full `cargo test -- --test-threads=1` (86 passed, 4 opt-in tests ignored), CI recovery WebKit fixture, saved-prompt and handoff WebKit regressions, and `git diff --check`. The live catalog diagnostic was explicitly run and passed against all four assigned repositories, both before and after the native error-handling changes. Existing bundle-size and Rust dead-code warnings remain. Retry deadlines use response time so slow requests do not shorten GitHub's retry delay. These changes are included in this checkpoint.

## Desktop CI and release foundations (2026-10-04)

The only previous workflow was version-tag Debian publication; ordinary pushes
had no CI workflows. Added `.github/workflows/ci.yml` for all branch pushes, PRs,
and manual runs: actionlint, frontend build/logic/version checks, native test
compilation on Ubuntu/Windows/macOS, plus serial Rust and mocked WebKitGTK tests
on Linux. Added `desktop-packages.yml` for manual/version-tag artifact builds:
Linux x64/ARM64 Debian and AppImage, Windows x64 NSIS, macOS Intel/ARM64 DMG.
Read-only tokens, bounded jobs, caches, lockfiles, tag/app-version validation,
ad-hoc macOS signing, and artifact retention are configured. Existing APT tag
publication remains separate. No release/store publication or signing secrets
were added. Nothing pushed.

`docs/ci-and-releases.md` documents release verification, signing/protection needs,
Linux baseline/ARM runner constraints, and the mobile implementation sequence.
Android/iOS jobs are intentionally not enabled: generated projects, mobile entry,
tray/CLI adapters, and small-screen UI are missing. Local workflow actionlint
1.7.12, shell syntax, matching/mismatching release-tag checks, frontend production
build, Linux Tauri debug application build, and both logic scripts passed.
Rust tests: 86 passed, 4 opt-in ignored.
All five configured WebKit fixtures passed individually against the existing
local Vite server, including four viewport sizes and 75/100/140/150% zoom.
The Xvfb orchestration script could not run locally (Xvfb not installed); its CI
job explicitly installs it. Hosted Windows/macOS/ARM builds and installers await
GitHub execution. The CI-monitoring reliability changes are included in the same checkpoint.

Autosave branches (`autosave` and `autosave/**`, matching the existing
`autosave/eh930-GX5MRXL-0e0293a2/wip` branch) are excluded from CI push and PR
target triggers. Job guards additionally skip autosave PR sources and manual
CI/package dispatches. Version-tag publication is unchanged. Actionlint and
`git diff --check` passed after the filter change.

Checkpoint review: all 13 pending files belong to CI monitoring, desktop
workflows, autosave filtering, supporting checks, or documentation. The UI runner
now starts Vite directly so its exit trap stops the server process. Final build,
frontend logic checks, 86 native tests (4 ignored), actionlint, release version,
shell syntax, whitespace, and credential-pattern review passed. Earlier passing
Linux native build and WebKit regressions remain applicable; only workflow/docs
and runner cleanup changed since those runs. No generated artifacts or unrelated
files are staged. Existing rustfmt baseline failure remains documented.


## Repository-wide commits and copyable automation logs (2026-10-04)

Branch enumeration already used shared local refs, but history only reloaded on
repository selection/manual refresh. It now refreshes when the repository object
is refreshed by Git events. Commit detection previously compared only checkout
HEAD: it now snapshots all local branch tips and detached worktree HEADs, checks
commit/merge/cherry-pick reflog reasons, serializes concurrent checks, deduplicates
unchanged tips, and queues separate branch events for commit-only jobs. Watchers
resolve the common Git directory, including when the linked checkout is itself a
worktree, and observe private worktree HEAD logs. A 30-second snapshot fallback
catches missed notifications. Shell context lookup remains checkout-local and
works for nongit folders as before. Actions still run in the linked checkout;
file/change-count conditions remain checkout-local. Rapid same-branch commits can
coalesce to the latest observed tip; remote-tracking refs are not local branches.

Automation log dialog adds Copy log with status feedback and clipboard error
handling, copying all displayed saved/live output sections and fallback results.
WebKit regressions cover copying, failure feedback, unchanged primary HEAD with
an agent branch commit, branch-creation suppression, event deduplication, context,
and two different branch commits queued together. Native temporary Git/worktree
fixtures cover shared branch enumeration, linked and detached commits, shared Git
directory resolution, and actual watcher delivery for a linked-worktree commit.
Production build and saved-prompt/CI WebKit fixtures passed. Native suite passed
88 tests (4 ignored) after separating checkout context from repository-wide
snapshot collection; the initial shell regression identified that distinction.
Changes remain uncommitted; nothing pushed.


Branch-list follow-up: relying on a changed parent repository object was not
sufficient, because the regular repository refresh preserves equal snapshots.
CommitHistory now requests branches directly on focus/visibility, every 15 seconds
while visible, and on debounced Git events, with request-generation protection
and listener/timer cleanup. WebKit regression proves a private/ branch appears
without a parent metadata change, can load its history, and a second branch
appears through the timer fallback. Production build and that regression passed.
The running app uses the expected gitcerberus.db; all refs and registered worktrees
for its four linked repositories were inspected read-only and none currently
contains a private/ branch. Asked for the repository/worktree path to locate the
user's specific branch rather than claiming it has been found.

Located the user's missing branch: `private/ci-37186394041` at
`/tmp/cerberus-ci-37186394041`, commit
`1bcca95178d5cbfed9c5c7a03d6a7fc2a72b99d4` (Fix desktop CI workflow lint and
condition dialog focus). It still exists. Its common Git directory is
`/tmp/cerberus-ci-repo-37186394041/.git`, a separate repository, not Cerberus's
linked checkout. That separate clone has the temporary worktree registered; the
linked checkout has neither the branch nor commit object. Repository-wide
watching cannot see refs in another clone. A later CI-correction run failed to
create `correction/ci-37186394041` in the primary repository due to Git metadata
permissions. No refs were fetched, merged, pushed, or modified during diagnosis.

## Shared copy feedback and automation write permissions (2026-10-04)

Read Mountlet's license-key copy implementation in app/src/main.ts and its green
corner badge CSS in app/src/style.css. Added shared CopyButton for automation logs,
prompt output, checkpoint prompt, GitHub device code, repository path, and
conversation copying. Buttons are icon-only with accessible names. The icon
remains visible and a green corner check follows clipboard contents, checked on
focus and every 400 ms while focused. Known in-app clipboard writes synchronize
buttons when reads are denied. Value changes clear stale indicators; failures
appear in accessible status and tooltip. Context-menu copy actions stay open so
feedback remains visible. Removed old success text/timed checkpoint icon swap.

The reported CI agent used edit/workspace-write with approvals disabled, so Git
metadata was protected and outbound network was disabled. Edit agent automations
now request the existing full execution mode on both profile and identity routes;
Codex thread and turn receive danger-full-access. This disables the sandbox rather
than granting narrowly scoped .git writes. Analyze-only jobs, drafting, and
interactive conversation permission choices are preserved. Existing saved edit
jobs get this on their next run; completed sessions need another run. The dialog
includes agent-permissions help. No CI-fix agent was launched, paid inference used,
Git credentials changed, or branch pushed during this work.

Validation: production build (TypeScript/dropdown check), 88 Rust tests with 4
opt-in ignored, saved-prompt WebKit (icon/badge, external clipboard change,
clipboard failure, full automation mode), card/branch UI fixture, four-size zoom
viewport matrix, and diff whitespace all passed. Transport fixture now verifies
both edit and full thread/turn policies. Saved-prompt test clears in-memory jobs
and mocks clipboard before React mounts; the earlier host-clipboard teardown
abort did not recur with that isolated fixture. All changes remain uncommitted.

## Running log entries and provider permission adapters (2026-10-04)

Automation logs now begin before each repository action, including notifications.
The dialog selects a newly running entry and updates that same entry from shell
streams, agent chat messages/activity, Copilot session events, and available CLI
output. Selecting an older run shows only its own content. In-memory updates are
immediate; serialized disk checkpoints are throttled to 500 ms and flushed at
completion/error. Native writes atomically replace the JSON file. The running
entry keeps its run ID when completed. In-memory completed entries are bounded.

Removed the saved-run placeholder and the generic Select "Choose…" fallback.
desktop/AGENTS.md now records the general rule: no placeholder menu options;
empty selectors are disabled or omitted, and every option is a real behavior.

The earlier full-mode change exposed adapters that rejected that mode. Copilot
now accepts edit/full and approves its tool permission requests for both; analyze
still permits only reading. Cursor accepts full through its force mode, and
Claude uses bypassPermissions for full. Codex continues danger-full-access.
This fixes Cerberus's "Unsupported Copilot permission mode" rejection; provider
or organization policies can still constrain the underlying tool. No paid agent
run was launched to verify provider access.

Validation: production TypeScript/dropdown/Vite build passed; Rust tests passed
(90 passed, 4 opt-in ignored); saved-prompt and CI WebKit fixtures passed with
exit status 0. Fixtures cover running-entry selection, live updates, completion
under the same run ID, absent placeholder options, and permission routing. The
CI fixture's WebKit child printed an allocator diagnostic after its successful
assertions; the fixture runner still exited 0. Vite retains its chunk-size
warning. Diff whitespace passed. All current changes remain uncommitted.

## Manual-run defaults and log following (2026-10-04)

Run once derives its selection from the eligible local repositories, defaulting
to the first while preserving a valid explicit choice. Display, button validation,
and execution share that value, including when repository options change. Empty
scope remains disabled. Audited app Select usages: account controls have real
None/Unassigned states or explicit account-selection buttons; other controls
initialize real values, and log selection is owned by its running/history logic.
Removed Select's misleading first-option display fallback for invalid values;
it now reports unavailable selection rather than pretending another value was
chosen. Recorded the selection-state invariant in desktop/AGENTS.md.

The log pane follows output at the bottom, pauses when the user scrolls up, and
resumes when they return to the bottom. Switching runs resets following.
Saved-prompt WebKit regression tests cover running without touching the repository
dropdown, explicit repository selection, overflowing log following, retaining a
scrolled-up position, and resuming at the bottom. Production build, that fixture,
four-window viewport matrix at 75/100/140/150% zoom, and diff whitespace passed.
Vite's existing chunk-size warning remains. No commit or push performed.

## Error notifications and manual branch-filter bypass (2026-10-04)

Inspected saved Post-commit review (correction) configuration read-only: commit
condition, correction/* inclusion filter, all repositories, enabled. Cerberus's
current checkout is wip. runSavedPrompt previously applied the saved branch
filter to manual runs and silently continued before creating a log, so this
combination ran no action and produced empty completion details. Manual Run once
now bypasses trigger/branch conditions in the selected repository's current
checkout; automatic filtering and saved repository scope remain in force. The
runtime dialog explains that branches are not switched.

Action, preparation, log, and handoff-emission errors no longer disable jobs.
Execution completion never restores an earlier enabled snapshot, so an explicit
disable during a run remains effective. Interval preparation failures advance
nextAt to avoid a scheduler-tick retry loop. Preparation errors create error log
entries too, preserving any current run output. Retired existing-conversation
configurations still undergo their existing disabled-schedule migration on read.

Failure notifications carry repository/run IDs. Toasts and notification history
offer Open log and Disable automation; disabled jobs show the latter as disabled.
NotificationCenter can open the log from any app page and selects that failed
run, even after newer successful runs. Opening from a notification closes any
existing panel-owned log dialog. Removing the automation removes those actions.

Validation: production TypeScript/dropdown/Vite build, saved-prompt, handoff, CI,
and four-window zoom viewport fixtures passed (runner exit 0), and diff whitespace
passed. Regression coverage includes automatic filtering versus manual override,
action/preparation failures remaining enabled, failure-log selection after a
newer success, explicit disable persistence, and disabling during execution.
The saved-prompt fixture now resolves Vite's actual savedPrompts/automationLogs
import URLs rather than copying api.ts's unrelated timestamp, avoiding duplicate
state stores during development tests. That fixture's WebKit child printed an
allocator diagnostic after successful assertions; Vite's chunk warning remains.
No paid agent run, settings write to the user's configured jobs, commit, or push.

## GitHub credential storage and reconnect refresh (2026-10-04)

Read-only Secret Service metadata diagnosis: org.freedesktop.secrets is currently
owned by GNOME Keyring, has only a session collection, and ReadAlias(default)
returns /. KDE's separate compatibility endpoint has a default kdewallet
collection. Neither endpoint's service-attribute search found Cerberus GitHub
entries. No secret values were retrieved, provider configuration changed, or
collections created. The pinned keyring 3.6.3 legacy default-target lookup calls
ReadAlias(default) when its initial item search is empty; the resulting NoResult
becomes the user's storage error. github.rs then obscured every storage cause
with a generic reconnect instruction.

Added github_credentials.rs shared by OAuth persistence/status/disconnect,
repository API calls, and Copilot (through oauth::github_token). Linux writes
target a named GitCerberus collection, independent of the default alias. Legacy
reads search service/user across collections without the default-alias fallback.
New entries take precedence; legacy fallback is only used when the named entry
is absent. Saving must succeed and match a fresh credential lookup before sign-in
reports success. Disconnect deletes matching service/user entries across the
active service's collections. Native macOS/Windows entry naming is preserved.
Storage access, missing tokens, and ambiguous credentials have distinct messages;
no plaintext storage or cross-provider token recovery was introduced. A stable
Secret Service provider and user sign-in are still required on this machine.

App.tsx also dropped forced catalog refreshes while an older lookup was in
flight. Reconnection now queues a fresh lookup and invalidates the older result,
preventing pre-reconnection warnings from being published after sign-in.

Validation: four new credential tests passed, production build passed, and the
saved-prompt WebKit fixture passed with a mocked OAuth reconnect while a catalog
request is in flight (including observing the visible repository warnings).
New module rustfmt and diff whitespace passed. Full Rust suite: 93 passed,
4 ignored, 1 existing Cursor wrapper-child cleanup test failed; isolated rerun
also failed its immediate process-state assertion. Cursor source was unchanged.
The remaining suite passed with that test excluded. WebKit child again printed
an allocator diagnostic after successful fixture assertions/runner exit 0;
Vite retains its chunk warning. No actual OAuth flow, paid agent call, credential
write, commit, or push was performed.

## Safeguarded branch removal from commit history (2026-10-04)

Commit history now has an icon button to remove the selected local branch. The
current app checkout's branch is disabled; native checks also protect the primary
worktree and app-linked folder. A cancellable preparation dialog lists the branch
tip, linked worktrees, and exact remote ref. Confirmation uses a revalidated plan
and displays completed steps plus any later error. It refreshes branches/history
after success or partial failure and selects an available branch if needed.

branch_removal.rs validates refs, parses worktree porcelain -z without losing
spaces/newlines, checks Git's upstream-or-HEAD merge eligibility before worktree
removal, calls worktree remove without force, then branch -d without -D. Remote
defaults to origin, with REMOTE environment override; absent origin allows local
only removal. Exact ls-remote distinguishes exit 2 (absent) from access failure.
A matching remote ref is rechecked, removed using normal push --delete, and the
remote fetched/pruned. No branch/checkout is switched or force-deleted. Changes
since confirmation are refused; completed steps are not automatically undone.
Remote operations use configured Git credentials, not a new app token flow.

Validation: eight native tests passed using temporary repositories and local bare
remotes, covering clean worktree/local/remote deletion, absent remote ref, dirty
and locked worktrees, unmerged/primary branches, stale tips, remote access failure,
and rejected remote deletion with partial success. Production build, shared card
WebKit fixture, and four-window zoom viewport matrix passed. UI regression covers
confirmation/cancellation at 100/140/150%, target preservation, refreshed branch
selection, failed preflight, and partial results. Rust suite excluding the already
failing Cursor cleanup test passed (101 passed, 4 ignored, 1 filtered). New module
rustfmt and diff whitespace passed. WebKit printed its existing allocator warning
after successful fixture assertions/runner exit 0; Vite retains its chunk warning.
Removed generated untracked bytecode for the two Python automation fixtures.
No user branch/worktree/remote was removed, no GitHub push performed, and no
project commit created. All accumulated changes remain uncommitted.

## Explicit forced deletion of unmerged branches (2026-10-04)

User authorized a force option for leftover alternate CI-correction branches.
Removal plans now report merge status instead of rejecting unmerged branches.
Merged branches retain branch -d. An unmerged plan shows its branch/full commit,
then Continue to forced deletion opens the second confirmation, requiring an
unchecked acknowledgement before Force delete branch is enabled. The native
command requires confirmation of the exact inspected unmerged head; changed
tips, merge status, worktrees, or remote tips require fresh review. Only then
does branch -D replace -d. Worktree removal remains non-forced, with primary and
app-linked checkouts, dirty files, and locked worktrees still protected. Results
identify forced local deletion explicitly. The dialog height accounts for zoom
so its warning/acknowledgement scroll internally with the footer accessible.

Validation: ten native removal tests passed, including refusal without/wrong
force confirmation, confirmed deletion of an unmerged branch with a clean linked
worktree, and preservation of a dirty linked worktree even with confirmation.
Production build and WebKit UI fixture passed; UI covers the second-step gate,
unchecked acknowledgement, exact commit submission, cancellation at 100/140/150%,
and forced-dialog bounds at 150%. New-module formatting and diff whitespace pass.
Existing WebKit allocator and Vite chunk-size diagnostics remain. No live user
branch was removed, no project commit or remote GitHub push performed; changes
remain uncommitted.

## Boolean handoff trigger variables (2026-10-04)

Handoff condition editor now saves optional handoffVariables as comma-separated,
case-sensitive identifiers. Every requested name must be JSON boolean true in
the incoming payload's variables object, e.g. {"variables":{"v":true}}. Plain
text remains compatible with triggers without requirements. Native inspection
and atomic claiming both filter; false/missing/string/invalid payloads remain
pending, while later matching emissions can run. Composite and standalone
schedulers pass the same requirements. Outgoing agent instructions and help
explain the format; scripts/notification payloads can emit the same JSON.

Validation: eight native handoff tests pass, including strict matching and
concurrent filtered claims; WebKit scheduler fixture confirms nonmatching queue
entries are preserved. Production build passes (existing chunk-size warning).
Automation UI fixture covers variable entry, condition chip, and dialog bounds
at 100/140/150% zoom. Changes remain uncommitted.

## Handoff flags wording and help (2026-10-05)

Trigger UI calls boolean variables flags. Emitting agents receive instructions
to interpret ordinary task wording (set v, mark v true, raise ready, conditional
flags), preserve names/case, and write actual JSON booleans in the existing
variables object alongside details. No schema migration or natural-language
parsing of payloads; deterministic trigger matching is unchanged. Emit handoffs
popover explains Agent wording and Shell JSON output with a quoted output path.
Documentation and fixtures updated. Production build and handoff scheduler
fixture pass; automation UI fixture checks flag labels and both help examples.
Changes remain uncommitted.

## Conditional handoff emissions (2026-10-05)

Emit handoffs accepts parentheses: summary, (review). Parenthesized names remain
in saved settings/edit fields, but runtime paths, shell environment keys, name
suggestions and pairing use undecorated names. Agents receive explicit optional
emission instructions; absent files emit nothing. Shell scripts decide by
writing inside an if condition. Empty payload files still emit. Duplicate names
with different decoration are rejected; conditional names require Agent/Shell
(not Notification, which emits automatically). Suggestions retain parentheses
when completing a conditional name. Help includes Agent wording and Shell if
commands, and docs explain lifecycle and syntax.

Fixed an existing ordering bug: agent prompt augmentation now happens after
outgoing paths are populated, ensuring instructions actually reach agents.
Validation: production build, WebKit handoff scheduler (skip and active emission,
undecorated paths, persistence, prompt instructions), and automation UI checks
pass. Existing Vite chunk warning remains. Changes are uncommitted.

## OR condition sets (2026-10-05)

SavedPrompt.conditionSets stores arrays of AND conditions; rows are combined in
OR. Legacy conditions remain a single set. automationConditions returns the
union for monitoring subscriptions; automationConditionSets returns rows for
evaluation. Pending events are keyed by job/repository/set and cannot satisfy
other rows. A match clears all pending rows for that job/repository to prevent
double runs. CI dispatch now handles both pass and fail alternatives. Shell
CERBERUS_CONDITIONS reports the matched set. Branch/repository scope and repeated
condition parameters remain shared, explicitly explained in editor/docs.

Editor provides colored rows, OR labels, AND separators, per-row adding/removing,
and an inline Add condition set button. Empty rows block saving; Manual remains
exclusive. Clicking an alternative parameter chip promotes that row into the
primary editing position; colors/order follow the displayed rows.

Validation: build, WebKit scheduler (separate partial matches, either OR row,
clear-after-run, CI pass/fail alternatives), automation UI (rows, different
colors, selectors at 100/140/150%, existing compact layouts), and card/branch
removal fixture pass. Existing Vite chunk and WebKit child allocator diagnostics
remain. During validation styles.css contained component source instead of CSS;
restored committed CSS plus prior copy/notification/branch/flag styles and new
row styles. Card fixture confirms prior copy/branch behavior. InfoPopover now
uses clamped top placement to stay in the zoomed viewport. All changes remain
uncommitted, no push or live automation run.

## Automation defaults, help, and card sizing (2026-10-05)

New automation creation (including incoming drafts) selects every current local
repository and includes future repositories by default. Editing retains saved
scope. While future inclusion is on, displayed targets follow the linked local
repository list; deselecting any repository snapshots the remaining targets and
turns future inclusion off. Manual still chooses its repository at run time.

Handoff help is a short summary with Agent wording, Shell output path, conditional
emission, and a boolean flag example. Detailed instructions moved to the separate
desktop/docs/handoffs.md guide, linked from the docs index and automation docs.
Automation list is a flexible, internally scrolling column. Cards never shrink,
and titles/summaries wrap to their content height rather than being truncated.

Validation: build and WebKit automation UI pass (default current/future scope and
existing workflows); card fixture passes with 30 extra long-title cards at
100/140/150% zoom, confirming no card shrink/clipping and independent list scroll.
Existing Vite chunk and WebKit child allocator diagnostics remain. Changes are
uncommitted; no live automation execution or push.

## Codex catalog disappearance regression (2026-10-07)

Read-only probe of the configured VS Code Codex app-server in the app's assigned
account home returned account:null from account/read, but model/list returned
eight models including gpt-6.1-sol, gpt-6-astra, and gpt-6-sol. Existing native
chatgpt_capabilities rejected the missing account before requesting models; the
hook then dropped data and the selector silently showed only Provider default.
No auth secrets were read/output, no login change or paid turn was executed.

Native catalog discovery is now independent of account verification, with quota
requests skipped for an unverified/mismatched account and a usageError explaining
reconnection. Agent execution verification remains unchanged. The frontend keeps
the last successful per-account catalog after failed refreshes and displays model
availability/account warnings in an info popover beside model controls. Saved
model selections survive. No hardcoded model list was added.

Validation: two native catalog tests (signed-out catalog/no quota read, verified
account pagination/usage), hook refresh-cache/account isolation checks, production
build, and automation WebKit UI fixture pass. Changes remain uncommitted.

## Checkpoint review and validation (2026-10-07)

All pending source, fixture, documentation, and new module files reviewed for
this checkpoint. No deleted files, generated artifacts, or credential-pattern
matches are included. The accumulated work includes repository-wide commit
monitoring and branch refresh, safeguarded/confirmed force branch removal,
shared copy controls, live execution logs and failure actions, provider editing
permissions/progress, GitHub credential persistence, boolean/conditional
handoffs, OR condition sets, all-repository defaults, and Codex catalog recovery.
Detailed docs match the current implementation; branch-trigger manual replay
remains a discussed design rather than an implemented feature.

Checks: production build (dropdown lint, TypeScript, Vite); ten frontend logic
scripts; five WebKit integration fixtures including viewport/zoom; full native
CI-style serial suite (108 passed, 4 explicitly ignored live-provider checks);
Clippy all targets completes with warnings. Default-parallel Rust testing passed
once and then hit the known unchanged Cursor wrapper-child cleanup race; serial
CI configuration passes. Repository-wide cargo fmt --check fails on pre-existing
formatting (confirmed against unchanged HEAD agent_edits.rs); new branch-removal
and credential modules pass rustfmt checks, and git diff --check passes. Existing
Vite chunk-size and occasional WebKit child allocator diagnostics remain.

Checkpoint review updated the chat fixture's mocked API/browser adapters and the
CI fixture to wait for dialog focus/menu rendering. Removed unused production
handoff wrappers (test-only now) and resolved a new Clippy formatting warning.
No live user branch deletion, paid agent run, credential change, or push was
performed. This checkpoint is intended to include all reviewed pending changes.

## ChatGPT Secret Service recovery (2026-10-07)

The active GNOME Secret Service still returned `/` for ReadAlias(default), even
though its persistent GitCerberus collection was unlocked. KDE's separate
compatibility endpoint had a kdewallet default. At the user's request to solve
the problem, set the active provider's default alias to the existing GitCerberus
collection. GNOME persisted the alias under ~/.local/share/keyrings/default.
A temporary noncredential item passed write/read/delete and was deleted. The
configured Codex runtime now reports Not logged in rather than a storage error
for the Cerberus ChatGPT identity. No real credential was read, deleted, migrated,
or created; browser sign-in is still required once. No provider was stopped or
replaced, and no plaintext fallback was enabled.

Codex RPC storage errors now explain storage repair, with read-only Linux
default-alias/lock diagnostics. Missing-account handling checks storage before
recommending reconnect. Browser login now verifies persistence through a fresh
Codex process before marking the identity connected. Regression coverage includes
a login process holding credentials that a new process cannot read.

Validation: full native serial suite passed (110 tests, 4 live-provider tests
ignored), ChatGPT account and capability frontend checks passed, Clippy all
targets completed with existing warnings, and git diff --check passed.
The temporary OS verification item was removed. No commit or push was made.

## Preserve and retry blocked actions (2026-10-07)

Handoff finish/stale cleanup retain payloads in archived/<name>/<emission>.txt
rather than deleting them. Explicit retry_handoff reclaims the exact ID and
original claimed path; archives are never polled as pending triggers. Failed
automation logs retain frozen job/account/prompt/model, incoming handoff, event
context, and conversation linkage. Retry is exposed on automation cards and in
the conversation list toolbar/context menu; composer retry delegates to the same
automation retry when applicable. Existing external-provider chats are reused.
Responses beginning Blocked retain retry context as well as provider errors.

Restored the exact reviewer-written revise payload from the earlier recovery
copy into Cerberus Git metadata's archived/revise/7e68d8c5-51a5-45cb-8c88-718092522651.txt.
Updated only the original login-failed revision log
abd2ef63-4211-4a11-9c11-0c65f2901144 with retry metadata linking that emission.
Its legacy definition is reconstructed from the saved automation with the
original logged command when the new frontend loads. Legacy conversations link
by original emission ID in their injected prompt. No queue event, paid agent
run, commit, or push was initiated. Previous keyring fixes remain uncommitted.

Validation: production build/TypeScript/dropdown lint; all frontend checks;
saved-prompt WebKit checks (blocked handoff + frozen-command retry, original
conversation retry), handoff checks; native serial suite 111 passed, 4 ignored.
Clippy all targets completed with existing warnings; viewport checks passed at
all fixture sizes/zooms. A native log round-trip check verifies retry metadata
survives persistence and is removed after a successful retry.

## Configurable handoff retention (2026-10-07)

Automation header settings opens a focused retention dialog. Native per-device
handoff-settings.json defaults to 24 hours, validates whole hours 1–8760, and
uses atomic persistence. The browser demo keeps the same setting in localStorage.
Archive timestamps start at the latest finished consuming run; retries renew
retention. Pending payloads and live claims are untouched. Stale claims archive
after their existing 30-minute lease, then receive the retention period.
Periodic/startup cleanup expires archives; saving settings also invokes cleanup.
Native retry checks age independently so expiry is enforced before deletion.
Blocked-run refresh checks retained payload availability and hides expired retry
actions in both automation and conversation lists. No real user's retention
setting was changed, and the recovered revise archive remains retained.

Validation: production build/TypeScript/dropdown lint; ten frontend checks;
saved-prompt WebKit fixture including settings persistence, 100/140/150% modal
zoom, frozen-context retry, and expired retry visibility; viewport matrix;
native serial suite 113 passed, 4 ignored; Clippy with existing warnings;
git diff --check. Native tests cover default/config persistence and expiry while
preserving old pending payloads and live claims. No commit or push.

## Automation conversation names (2026-10-07)

Both profile-based sendAgentMessage and external-provider runExternalAutomation
receive the saved automation title when creating an in-app conversation. This
prevents injected handoff instructions from becoming list titles. Existing chat
names (including user renames) are preserved on retries and continuations.
Naming is app metadata; external provider-owned titles are not modified. The
legacy AgentComposer is not mounted, so no unrelated manual composer UI was
introduced. Tests cover explicit profile-chat naming and continuation, plus
external automation naming and blocked-action retry naming in WebKit.

Naming validation: production build/TypeScript/dropdown lint, chat logic checks,
and saved-prompt WebKit checks passed. The fixture now waits for log completion
and checks the newly created named conversations rather than older fixture
records retained by WebKit storage. Whitespace review passes. No commit or push.

## Commit loading, concurrent contexts, and integration recovery (2026-10-07)

Commit requests now ignore redundant selections, survive repository metadata refreshes, and provide a bounded wait with retry. History timestamps are visible; the manual commit picker is newest first. Automation cards show separate active and recent contexts with their own logs. Identical active contexts are deduplicated; selected-revision agents use retained isolated worktrees.

Reconciled divergent wip histories and incorporated the approved bare-repository fixture correction. Both reviewed correction branches and their clean worktrees were removed after merging; no matching remote correction branches existed. Main and autosave were preserved. Older stashed account-storage and blocked-action retry fixes were recovered and combined with independent execution contexts. Safety stashes remain until the pending work is checkpointed. No push.

Recovery note: the combined implementation stores retention in `handoff-retention-hours` and retains completed payloads in `consumed` while accepting legacy `archived` payloads. Earlier sections describe the original stashed implementation.

Final verification: production build (dropdown lint, TypeScript, Vite), chat/agent logic, workflow actionlint, WebKit automation-actions/CI/handoff/viewport checks, and native serial suite (114 passed, 4 live-provider tests ignored). Clippy completed with existing warnings. Parallel native testing exposed the known Cursor child-cleanup race; serial verification passed. Saved-prompt browser coverage also checks frozen-prompt retries and expired handoff visibility.

Checkpoint review restored the consumed-input marker for successful Agent, Git, and Notification actions after the stash reconciliation. Successful actions retain their handoffs outside the pending queue rather than requeueing them.


## Durable conversations, sleep protection, and contextual retries (2026-10-08)

The browser conversation record stopped at approximately the WebView's 5 MB quota;
newer completed activities still existed in native automation logs. Added per-chat
atomic SQLite upserts (agent-conversations.db), compact browser fallback records,
stream/session checkpointing, log metadata, and startup display recovery. Legacy
history was recovered into the durable store with backups under app data's
handoff-recovery/conversations-20261008. Recovered the original first review's final
reply from its assistant.message + assistant.idle events and repaired its running
log to completed. Large Unicode activity cannot exceed native byte limits on log
checkpointing anymore.

The later review rerun (190d2a60) reviewed 718984a, not CI correction 993893e. The
correction review (37d469fd) completed and emitted integrate. Its downstream
integration (40d043d1) stopped before completion; its exact integrate emission
37d469fd remains consumed/retained. Recovery links that failed run to the original
Copilot session and handoff; it does not launch a turn. Cards show active and blocked
contexts only; the retry button is inside its specific failed row. Completed runs
remain in the log dialog.

Removed five clean completed app worktrees and their private/automation-* refs,
after proving their commits remained referenced elsewhere. Kept correction/
desktop-ci-37687266495-20261007 at 993893e and the interrupted integration checkout.
Native success cleanup applies the same policy. Dirty work and unique commits stay;
a continuation can recreate a cleaned checkout at its recorded revision. Included
the already-approved missing-login diagnostic assertion from the correction.

Native jobs acquire RAII sleep inhibitors. Detected local activity adds an expiring
heartbeat lease. Linux uses a logind fd, macOS caffeinate -i, Windows execution
state on a dedicated worker thread. Runner and UI completion timers exclude long
suspend gaps; live connections continue on wake. Provider disconnects and process
termination still require explicit retry/resume, with saved session/input intact.
The real Linux inhibitor lifecycle test registered and released its lock successfully;
macOS and Windows behavior is implemented but not exercised on this Linux machine.
No paid provider turn, push, or new commit was initiated for these changes.

Validation: production build/type checking/dropdown checks passed; native serial
tests passed (117, with five environment/provider tests ignored); the real Linux
logind lock lifecycle test was run separately and passed. Conversation quota,
streaming checkpoints, suspend waits, exact-context recovery, existing chat checks,
WebKit automation action/persistence fixtures, and viewport/zoom checks passed.
Clippy completed with existing warnings; formatting of new modules and diff
whitespace checks passed. Native changes require a desktop rebuild/restart.

## Run management and eventual checkout cleanup (2026-10-08)

Added native active-checkout leases to serialize cleanup against starts, plus
startup/30-minute safe cleanup sweeps after blocked retention. Agent instructions
explicitly assign checkout cleanup to Cerberus and require reporting verification
as pending. Dirty/unique work is retained without force. Compact run rows include
exact context with inline retry, dismiss, and delete actions. Dismissal is a durable
log flag; conversation retries remain available. Confirmed run/log deletion waits
for pending checkpoints, removes cache/disk/retry, and protects active runs.
Conversation and handoff history stay independent. The settings gear opens general
Automation settings, currently containing handoff retention.

Validation for run management: production build passed; native serial suite passed
117 tests (five ignored). WebKit actions verified persistent dismissals and confirmed
log deletion, alongside exact retries; settings/persistence and multi-size viewport
checks passed. Diff whitespace and new checkout module formatting passed.

## Bulk logs and acknowledgement regression (2026-10-08)

Added confirmed Delete all for one automation across all repositories/dismissed runs,
using full native history, serialized existing deletion, and active-run protection.
Batch cleanup runs once; partial failures include deletion counts and error details.
Fixed acknowledgement incorrectly requiring overall error state (concurrent jobs
can stay running with errorUnread true). The open log subscribes to state updates
and clears unread flags while open. Blocked row red borders now reflect unread
state, retaining neutral retry rows after inspection. Regression fixtures cover
concurrent errors, persisted acknowledgement, new errors after closure, cancelled
bulk deletion, cross-repository deletion, and retained active runs.

Validation: production build/dropdown/type checks, chat and conversation-recovery
checks, expanded WebKit action regressions, and multi-size/zoom viewport checks
passed. Bulk deletion refreshes log/cache observers once per batch. A WebKit child
teardown diagnostic appeared after one successful action run; a clean rerun passed
all assertions without that diagnostic. No new native changes in this follow-up.

Checkpoint review: safe checkout cleanup now atomically records final HEAD in a
sibling .revision file before removal, so later continuation preserves commits
made since its trigger. A regression assertion restores that final revision.
Copilot timeout ticks no longer reset under continuous events; macOS caffeinate
also watches the app PID to release on termination. CI now runs the new conversation
recovery check and expanded automation action fixture.

Native checkpoint validation exposed an existing race in Cursor's process-group
shutdown assertion: SIGKILL delivery to the wrapper child is asynchronous. The test
now polls termination for at most one second instead of checking immediately.
Production shutdown behavior is unchanged.

Review also protects resume preflight with the checkout lease. Startup recovery
now processes interrupted running logs even when a newer durable transcript exists,
preserving that full transcript while reconstructing its exact blocked retry.

Final checkpoint validation: production build/TypeScript/dropdown checks, release
version checks, four frontend logic suites, actionlint, Python/shell syntax,
formatted native module checks and whitespace checks passed. All six WebKit
fixtures passed against the existing Vite server, including four window sizes
and zoom variants (the isolated port-3000 wrapper was not used). Native unit/bin/
doc tests passed: 117 unit tests, five ignored; the real logind lifecycle test
passed separately. Clippy completed with remaining pre-existing warnings. The
Cursor termination assertion race was corrected after its initial failures.
Ignored private data, dependencies and build outputs remain excluded.

## Automation loop reconciliation and cleanup (2026-10-08)

The extra revise/integrate runs consumed newly emitted handoffs, not automatic
replays of retained consumed handoffs. An explicitly retried older CI integration
published 993893e while the local checkpoint ed7a55a still contained that fix with
a different comment. Publish requested revision over that comment conflict;
4454460 aligned it. A subsequent integration requested another revision even
though that small correction was already in the target. Several agent reports
also supplied incorrect full upstream SHAs. Prompts need verified Git evidence,
the complete original publication goal, and terminal handling of duplicate/no-op
corrections. The user disabled Review while another AI improves the prompts.

Local wip now reconciles the checkpoint, its comment correction, and upstream CI
history without dropping checkpoint features. No remote publication was performed
during this cleanup. Five inactive temporary worktrees were safely removed; final
HEAD .revision markers preserve continuation context. Nine obsolete temporary
branches are removed with normal merged-branch deletion after reconciliation.
Seven obsolete handoff payload copies from this resolved lineage were retired
from scheduler storage; conversation/log audit history and unrelated handoffs
remain intact. Pending/claimed payloads were not removed.

Recovery backup: ~/.local/share/dev.gitcerberus.app/handoff-recovery/
cleanup-20261008T194404Z/. Includes the retired handoff payloads and the reviewed
worktree's package-lock.json plus binary diff: npm had only added dev metadata
to three packages. That incidental change was restored before removing its
worktree. Main, wip, autosave, and existing recovery stashes are retained.

Cleanup validation: production build, TypeScript and dropdown checks passed
(existing bundle warnings remain); native tests passed 117 with five ignored,
and binary/doc tests passed. Diff whitespace checks passed.

## Notification interruption recovery (2026-10-08)

Commit reminder had a stranded running log. Startup recovery only considered
agent automations, while the scheduler refuses orphaned running jobs. A restart
between the initial log write and final completion could therefore pause even a
notification indefinitely. Startup now finalizes orphan notification logs and
clears the stale job state without disabling or replaying them. Notification
notices carry run IDs as persisted delivery evidence. Confirmed delivery with no
pending handoff emission is recovered as completed; uncertain delivery/emission
is preserved as an error and future triggers proceed. Active runs are protected.
The initial log records pending handoff emission independently of later edits.

Validation: production build/TypeScript/dropdown checks passed. Expanded WebKit
action fixtures cover legacy orphan recovery, enabled-state preservation, next
run completion, and confirmed delivery recovery. First run hit the existing
140% menu-placement check; rerun passed all assertions, with a WebKit allocator
diagnostic on child teardown. Whitespace checks passed.

## Configurable manual automation inputs (2026-10-08)

Added a compact Manual inputs section beside outgoing handoffs in the automation
editor. Users define names, labels, types, options, defaults, and required text/
number inputs. Run once collects text/number fields, boolean checkboxes, radio
choices (up to four), or larger choice dropdowns. Values are validated before
claiming the trigger handoff. Agents receive typed JSON context; Shell exports
CERBERUS_INPUT_<UPPERCASE_NAME> without interpolating command source. Automatic
triggers omit manual inputs. Values are persisted in native logs, displayed and
copied with log content, and saved in blocked retry snapshots. Recovered agent
runs also retain those inputs. Input names cannot collide ignoring case.

The editor stays folded by default to preserve the compact existing dialog.
Docs and in-app help include the release major/minor/patch example and the Shell
variable convention. CI runs the new pure input validation/default/environment
regressions. WebKit fixtures cover editor persistence, defaults, required fields,
runtime control types, literal Shell context, Agent JSON prompts, and retry
values after changing defaults. Native tests verify literal environment export
and JSON log persistence. No paid agent turn was initiated during validation.

Manual-input validation completed: production build, TypeScript/dropdown checks,
pure input regression suite, actionlint, Python syntax, and whitespace checks
passed. Native tests passed 117 (five ignored), with binary/doc tests passing;
Clippy completed with existing 20 library/17 test warnings. WebKit persistence/
Agent delivery and action/retry fixtures passed; new long-choice keyboard/zoom
checks passed at 100%, 140%, and 150%. Four-window viewport checks passed. The
first layout run caught an extra empty-editor row; folding it beside handoffs
resolved the regression. A WebKit teardown allocator diagnostic occurred after
one successful fixture run; final action rerun passed without it. Desktop native
changes require rebuild/restart. Changes remain uncommitted.

## Single-name manual inputs (2026-10-09)

Removed the separate Label field. One readable name is used in the editor and
run dialog, with a generated script-compatible identifier shown beneath it.
Spaces/punctuation become underscores, accents are normalized, leading digits
get a prefix, and names without ASCII letters receive a stable hashed identifier.
Colliding generated identifiers are rejected. Existing labeled definitions are
unified internally while retaining their old script identifiers; explicitly
renaming an input regenerates its identifier. Old retry snapshots remain readable.
Docs and in-app help explain the convention.

Single-name validation: build/TypeScript/dropdown checks and identifier generation,
collision, Unicode, and legacy-compatibility regressions passed. Expanded WebKit
actions verified the single Name field, retained legacy variable, generated renamed
variable, persistence, and existing keyboard/zoom/retry behavior. Final rerun
passed without the earlier WebKit teardown diagnostic. Diff whitespace passed.

## Stable release and shared workflow preparation (2026-10-09)

Reviewed local Mountlet CI/package workflows and the external 1100 APT receiver.
Mountlet is unchanged. Cerberus previously packaged all desktop targets as Actions
artifacts but only published x64 Debian via an independent tag build. Extracted
read-only reusable tauri-check.yml and tauri-package.yml with caller app paths,
check/preparation/verification commands, configurable package matrix, and variant
artifact names. Cerberus callers consume these locally until a dedicated shared
repository is provisioned; no unpublished external dependency was introduced.

Stable publish.yml now requires a matching strict stable tag reachable from main,
runs the full CI gate, builds all five targets, verifies requested bundle outputs,
and stages a GitHub release draft with uniquely named installers and SHA256SUMS.
Live tag resolution protects against lightweight/annotated tag movement before
draft creation. Retry can finish the same-commit draft but refuses to mutate a
published release or different-commit draft. After draft staging, APT dispatch
reuses the matrix's x64 Debian package and existing external publication payload.
GitHub promotion requires CERBERUS_PUBLISH_STABLE_RELEASE=true and the stable-release
environment; configure required reviewers there before enabling it. Drafts remain
the default because current Windows packages are unsigned and macOS ad-hoc signed.
No release, tag, repository, secret, remote setting, or push was created locally.

Shared repository proposal: 1100soft/app-workflows (private). Git remotes confirm
1100soft as the current owner, despite the colloquial organization name 1100.
GitHub CLI authentication currently returns HTTP 401; actual organization access,
secrets, repository creation, and hosted execution could not be verified. Mountlet
can adopt generic checks first; packaging migration needs app-owned variants,
credentials, smoke/MSIX checks, signing and R2/preview policy preserved. See the
updated CI/release guide for exact file paths, inputs, migration and pinning.
Mobile remains a separate adapter/project/signing task, not a placeholder job.

Release workflow validation: actionlint passed for all five workflows; Bash
syntax, release version agreement, and whitespace checks passed. Three Python
release tooling tests cover collision-safe/checksummed assets, invalid/empty
inputs, same-commit draft retries, published/wrong-SHA refusal, API failure, moved
tags and annotated tag resolution. No hosted build/publish run was initiated,
and secrets/signing were not available for remote verification. The unrelated
manual-input/notification changes remain pending alongside this work.

## GitHub creation and account-list repair (2026-10-09)

GitHub account selectors no longer treat absence from the cached repository
catalog as proof of missing access. Connected GitHub identities remain selectable;
native assignment still verifies access directly. The creation/configuration
form can create an empty private-by-default remote under the selected account
or an organization URL, and links origin without committing or pushing. Native
token handling stays outside IPC; existing remotes are rejected for creation,
and ambiguous POST failures advise checking GitHub before retrying. A failed
remote creation preserves the initialized local repository and chosen account.
See desktop/docs/repositories.md. Validation covers stale/empty catalogs, mocked
GitHub HTTP responses, partial local preservation, no commit/push, and invalid
branch validation before initialization. No actual GitHub repository was created.

## Account-authorized models, shared CI review, and editor position (2026-10-09)

Supersedes the earlier bundled-catalog fallback: account-specific Codex model
choices now require a live ChatGPT catalog from api.openai.com/v1/models. Native
code refreshes Codex authentication, reads that account's Codex Auth keyring entry
using its canonical CODEX_HOME identifier, and keeps tokens entirely native.
Only visibility=list choices reach IPC, retaining app-server reasoning metadata.
Failed availability checks hide choices; account scopes use the intersection of
all routed ChatGPT accounts. Unsupported saved options no longer reappear in the
picker; saves use the displayed Provider default. Explicit model execution checks
current account availability before starting an agent; errors never disable jobs.
The Codex keyring naming/schema integration is isolated in codex_models.rs and
must be reviewed if the provider changes its credential format.

The main automation editor has a stable top anchor with an internally scrolling
body; header navigation does not move when cycling between different action types.
WebKit regression checks exercise repeated navigation at 100/140/150% zoom.

Reviewed CI_MIGRATION_HANDOFF.md and the pinned shared workflows at local
/home/eh930/project/apps/CI (1100soft/CI). This supersedes the earlier proposed
app-workflows repository/local reusable prototypes: Cerberus now consumes commit
859fc753347512c1e64d50f487251d41b0778925. App triggers/autosave guards, five package
targets/artifact names, stable tag/main/version gates, draft release policy and
explicit APT permissions remain app-owned. Shared contract tests (4), Cerberus
release regressions (3), and actionlint passed. No push, remote policy change or
hosted publication was performed. Publishing the shared commit and permitting
private workflow access remain prerequisites for hosted caller execution.

Remote verification during review: noninteractive git ls-remote for CI returned
Repository not found / authentication failed. This does not establish whether
the shared SHA has been published; hosted access remains unverified. Model catalog
verification was exercised with fixtures; no unlocked matching app account
credential was available here for a live account catalog check.

Final validation for this task: production build/dropdown checks and model hook
regressions passed; native suite passed 124 tests with 5 intentional ignores.
Automation action/navigation fixtures passed at 900x620 and 1280x720, with zoom
100/140/150%. Viewport fixtures passed at four window sizes and zoom 75/100/140/150%.
The broader saved-prompts fixture passed on sequential rerun; an earlier concurrent
UI-fixture run reported a retention-dialog bound failure, so do not run these
shared WebKit browser-state fixtures concurrently. Workflow lint, shared contract
and release tooling tests, new-module rustfmt, and diff whitespace checks passed.

## Model-picker regression repair (2026-10-09)

Supersedes the preceding live-catalog implementation. It incorrectly applied the
separate SIWC Responses/API flow to Codex CLI sign-ins and guessed CLI credential
storage details. Removed direct keyring/token access, api.openai.com/v1/models
calls and the added sha2 dependency. Native catalog loading again uses model/list
with the configured account-specific Codex runtime. Account/usage errors do not
remove the runtime catalog. Model filters exclude hidden entries, the confirmed
ChatGPT-incompatible gpt-6-luna, and explicit model rejections recorded per account
for 24 hours. Network/other errors do not remove models. Multi-account scopes still
use common choices; connected accounts supply catalogs before repository routing
is configured. Catalog advertising alone is not an entitlement guarantee; do not
claim otherwise. No inference probes or authentication-schema assumptions remain.

Repair validation: native suite passed 124 tests with 5 intentional ignores;
updated Codex-specific regressions passed 14 tests, including Sol catalog
preservation during account warnings and exclusion of Luna. Production build,
model hook and chat regressions, rustfmt for codex_models.rs and diff whitespace
checks passed. Explicit model failure immediately refreshes frontend catalogs.
No live inference/model access probe was made, and no credentials were read by
the repaired model discovery implementation.

## Preserve proven model access across catalog omissions (2026-10-09)

The sole active app ChatGPT account's current models_cache.json omits GPT-6.1
Sol, but its durable conversation history contains two completed runs explicitly
using gpt-6.1-sol. Catalog omission is not proof of denied access. Capabilities
now supplement runtime choices with models that completed under the same profile,
unless a newer explicit access rejection, active account denial, or confirmed
compatibility exclusion applies. Existing runtime ordering is preserved. Native
regressions cover Sol surviving omission, account isolation and later rejection.
No live inference was performed to probe access; only model/status/account
metadata was inspected, with no conversation text or credentials printed.

## Root cause and runtime-based model discovery (2026-10-09)

Controlled live catalog comparison used the same app CODEX_HOME, ChatGPT account,
OpenAI provider, keyring storage and gitcerberus client identity, changing only
executable version. Account/read recognized ChatGPT in both. PATH Codex 0.154.0
listed Astra and 5.6 models but omitted 6.1 Sol/6 Sol/6 Luna. VS Code's installed
0.162.0-alpha.17.2 listed all three. No inference, credentials extraction or client
impersonation was used. The omission comes from runtime-version catalog behavior,
not proof that the account lacks access to Sol. Earlier provider resolution took
PATH/legacy profile paths first and did not consider installed extension runtimes.

Automatic Codex discovery now probes bounded --version calls and chooses the
newest installed runtime by semver, including platform-matching local VS Code,
VS Code Insiders/Server, and Cursor extension executables. Stable beats prerelease
at the same version. Explicit saved/environment overrides remain authoritative.
Capabilities pin the resolved executable and expose its path/version; agent
execution uses the same resolver. App-managed discovery and execution both force
the OpenAI provider and remove inherited originator overrides, retaining the
honest gitcerberus identity. Configuration-change events refresh model catalogs.

Removed all model-name incompatibility rules and the successful-history model
injection; these earlier workarounds are superseded. Catalog metadata and ordering
come from the configured runtime. Explicit server model rejections are scoped to
account plus executable fingerprint (path/size/mtime), expire after 24 hours and
are written atomically. A runtime upgrade/switch re-evaluates models instead of
inheriting obsolete denial evidence. Source info in the automation editor makes
future discrepancies diagnosable. No installations, settings overrides, pushes
or credential changes were made by this investigation.

Runtime-root-cause validation: live account/read + model/list comparison recognized
the same app ChatGPT identity in both runtimes; it showed Sol omissions in 0.154.0
and the Sol entries in 0.162.0-alpha.17.2. Production build, model hook/chat checks,
126 native tests (5 intentional ignores), automation UI checks at 100/140/150%
zoom, new-module formatting and diff whitespace checks passed. Resolver tests
cover newer extension over older PATH, stable over same-version prerelease,
platform-specific extension discovery and explicit override precedence. Model
filter tests include future catalog entries without hardcoded exclusions and
account/runtime isolation of explicit rejections.

### Codex catalog versus inference restriction follow-up

The Sol/Luna cached metadata exposes identical visibility, API-support, and access-program fields. Catalog visibility is not proof of ChatGPT inference support. The reported Luna 400 explicitly rejects ChatGPT-account usage; successful Sol runs establish different actual support, but the server-side reason for that policy is not exposed. Fixed rejection scope: explicit ChatGPT-account restrictions survive runtime changes for that account (24-hour TTL); generic model errors remain runtime-scoped. Added a regression using the exact reported JSON error, retaining Sol and isolating other accounts, plus expiry coverage. Targeted codex_models tests: 3 passed. Historical failures predating rejection recording cannot be assumed to have a persisted denial; no inference probe or credential extraction was performed.

### Checkpoint: automation navigation and pending feature work

Previous/next automation actions now wrap at both ends, including Alt+Left/Right, preserve the fixed header position, and save edits before switching. Single-item lists keep navigation disabled. WebKit regression covers both boundary crossings and edit persistence. The context-menu fixture now waits for zoom layout before opening the menu.

Checkpoint validation: production frontend build (dropdown/type checks included), 127 native tests passed / 5 opt-in tests ignored, seven frontend logic suites, three release-tooling tests, actionlint 1.7.12, shell syntax checks, formatting checks for new native modules, and diff whitespace/credential-artifact review. WebKit repository creation plus automation actions/saved prompts/CI/handoffs/card reorder/viewport fixtures passed at multiple sizes and zoom levels. Existing build-size and native dead-code warnings remain. No hosted Windows/macOS builds, live GitHub creation, release publication, or inference probes performed. Shared CI SHA remains unpublished/access-unverified; publish the CI dependency and configure access before pushing callers. This checkpoint includes all intended pending Cerberus changes; no push.

### Worktree-aware fast-forward shortcut (2026-10-10)

Commit history exposes the selected branch upstream, ahead/behind counts, an icon-only fast-forward action, and visible unsafe reasons. Counts use cached tracking refs; action fetches the configured remote then rechecks. Branches checked out in linked worktrees advance with merge --ff-only and autostash disabled after clean-state/unfinished-operation checks. Unchecked branches use a local Git fetch ref update that refuses non-fast-forwards and checked-out branches. No force, reset, stash, rebase, or merge commit. Native Git-change event refreshes repository state/history. Documentation and the Linux WebKit CI suite include the feature. Validation: production build, three native branch-sync regressions (linked and unchecked branches, dirty/divergent refusal, real bare-remote fetch/recheck), WebKit feature checks at minimum/wide sizes and 100/140/150% zoom, full viewport fixture, formatting and diff checks passed. Actual user branches were not advanced, and no commit/push performed.

### Grouped branch presentation (2026-10-10)

Commit history separates permanent refs, temporary refs in use, and temporary refs retained for potential reruns with labeled groups and distinct borders. Native branch_listing supplies worktree metadata and distinguishes idle managed checkouts from active native run contexts. Temporary namespaces are documented in repositories.md; other refs stay permanent. External worktrees holding temporary refs count as in use (reserved checkouts), not presumed active agents. Active frontend automation IDs update managed branch state immediately and refresh native metadata at lifecycle changes. Full branch names expand on selection/hover/keyboard focus; grouped keyboard navigation and deletion remain intact. Retained grouping describes branch preservation, not guaranteed resumability or automatic cleanup of external branches. Validation: production build, two native classification/worktree lifecycle tests, WebKit grouped-name and navigation checks at minimum/wide sizes and 100/140/150% zoom, existing card/removal regression and full viewport fixture passed. UI fixture waits for stylesheet/font readiness before measuring name expansion. Pending fast-forward feature remains included; no commit/push.

### Retained branch cleanup schedule and stable hover (2026-10-10)

Retained app-managed branches display a local-time Delete after timestamp (Cleanup due after expiry), calculated from linked checkout creation metadata and the configurable handoff retention period, default 24 hours. Periodic cleanup now respects that deadline as well as active/blocked leases and existing dirty-worktree/unique-commit safeguards. The timestamp is the earliest cleanup attempt while the app is running, not a guaranteed deletion time. Unmanaged branches explicitly show No deletion scheduled. Hovered branch names render in a bounded absolute overlay with pointer events disabled; tab geometry and click targets remain fixed. Selection and keyboard focus still expand names. Documentation covers these distinctions. Validation: production build, three automation-worktree tests including retention expiry/protection, two branch-listing tests including deadline metadata, minimum/wide WebKit branch-list checks at 100/140/150% zoom with hover geometry assertions, card/removal regression and full viewport fixture passed. No commit/push.

### Compact branch metadata (2026-10-10)

Cleanup metadata now occupies a top-right trash/clock + local HH:mm indicator instead of an extra row. Full dates and unmanaged-branch explanations remain in hover help. Branch icons stay inline and cannot wrap onto their own row. Added the compact layout convention to desktop/AGENTS.md. Production build and minimum-size WebKit branch checks at 100/140/150% zoom passed, including compact time format, absolute metadata positioning, inline icons and unchanged hover geometry. No commit/push.

Checkpoint validation for pending branch features: frontend production build/type and dropdown checks passed; full native suite 133 passed, 5 opt-in tests ignored. New branch-list fixtures passed at minimum/wide sizes and 100/140/150% zoom; fast-forward, card/removal and full viewport checks passed. Card/removal fixture returned success and exit 0 on rerun but WebKit emitted a heap diagnostic during subprocess shutdown; assertion success does not establish a clean WebKit teardown. Native module formatting, shell syntax, diff whitespace and credential/artifact review passed. No push or user branch fast-forward performed.

### Interrupted aggregate state must not suspend scheduling (2026-10-10)

Review had enabled=true but stale state=running with no running log; interrupted(job) guards silently suppressed all future triggers. Removed those guards from automatic execution and all scheduler paths. Aggregate saved state is presentation metadata; actual context execution leases still prevent duplicates, while interrupted logs/conversations and retry contexts remain preserved. No automatic replay of a missed historical commit or blocked run. Regression covers single commit trigger and OR handoff/commit sets beginning from stale running state, asserting fresh SHA delivery and enabled status. Production frontend/type/dropdown checks and wide WebKit saved-prompt suite passed. Minimum-size suite stopped earlier at retention dialog overflow at 140% zoom, before the new regression; not reported as passing. Fixture now supports explicit window dimensions. No commit/push.

### Catch up overdue worktree cleanup at startup (2026-10-20)

Startup and periodic checkout sweeps now run independently of conversation/handoff recovery, retry after recovery (including failures), and isolate repository errors. Previously a slow/failed recovery chain could prevent the sweep. Native cleanup also accepts agent-named temporary namespace branches inside managed worktrees, excluding the branch itself from commit-preservation evidence; permanent/arbitrary names, dirty worktrees, active/protected runs and unique commits remain protected. Shared temporary namespace classifier avoids drift. Regression maintenance runner covers hanging/failed recovery and initial sweep failure; four native worktree tests cover expired startup-equivalent sweeps, agent-named branches, unique commits, and permanent branch refusal. Maintenance check added to CI.

Cerberus test-rebase was created by Publish run 13ec53fb-f873-4bf0-bad2-4d220a58fa2d on 2026-10-10 22:08:51 Europe/Oslo, via git checkout -b test-rebase 318dc01 followed by git rebase origin/wip. Reflog and saved activity agree. Its caea2b3 tip is also held by correction/reconcile-318dc01-20261010; neither is present on local wip. One old private managed checkout is dirty. No actual user worktrees/branches were removed during investigation. Production build/type/dropdown, maintenance logic tests, four native worktree tests and diff/format checks passed. No commit/push.

### Reconcile divergence and remove leftover agent worktrees (2026-10-20)

Fetched origin: local wip had e0fc519/318dc01 while origin/wip had three CI corrections through 3320766. Merged origin/wip without rewriting either history in 3022eed; verified its complete tree equals the agent rebased candidate caea2b3. Local wip is now ahead 3 / behind 0. Removed the remaining Cerberus managed worktrees after inspection: cafd089f had only generated .github/scripts/__pycache__/prepare-release-assets.cpython-312.pyc (no source edits), and Publish checkout 13ec53fb was clean. Deleted their old private refs, the other merged private run ref, merged correction/desktop-ci-37995840046-20261009, and test-rebase. The latter needed forced ref deletion because its rebased commit identities are not ancestors; exact tree equivalence with the committed merge established preserved content. Only the main checkout remains. Added Python-cache ignore rules to prevent validation artifacts keeping worktrees dirty. Pending startup-cleanup edits were stashed and restored intact; no user changes discarded and no push. Frontend production build and three release-tooling tests passed; maintenance tests passed after restoration. Repository-creation WebKit fixture failed its minimum-window overflow assertion; not reported as passing.

### Readable credential-store notifications (2026-10-20)

CI access notices now group repositories sharing local storage failures, explain monitoring impact separately from workflow failure, provide numbered recovery steps (unlock only if locked; save work/restart desktop session if already unlocked or unresponsive; reconnect only after missing/expired token), and link to verified official GNOME/KDE help. Raw per-repository errors are preserved under collapsed Technical details. Toasts show a recovery-steps action, history respects line breaks and scrolls; older saved CI storage notices receive the readable presentation too. Added exact external URL allowlist entries and rejection test for appended redirect query. Logic tests cover grouping, mixed access errors and retained diagnostics; WebKit checks recovery steps, diagnostics disclosure, help action and 100/140/150% zoom. Production build/type/dropdown, logic suite, native external URL test and WebKit fixture passed. Earlier cleanup/divergence pending edits remain preserved. No commit/push.

### Review account-reconnection changes (2026-10-20)

Reviewed other-agent edits to oauth.rs, chatgpt_accounts.rs, lib.rs and IdentitiesPanel.tsx. Removed unproven restart-caused-signout wording and permanent profile disconnect writes on verification failure. GitHub verification now has a 10-second HTTP timeout: successful user lookup means connected, 401/missing credential means disconnected, other network/HTTP/storage errors mean unavailable with error context. ChatGPT account/read snapshots distinguish null/missing authentication, explicit refresh-expiry failures, malformed responses and runtime/storage failures; statuses never persist logout or alter assignments. Verification runs off the IPC thread; settings reads no longer trigger a duplicate Codex verification. Identities refreshes on mount/focus, ChatGPT state refreshes on focus, and a failed whole-profile refresh invalidates stale connected display. Cards show Disconnected + Reconnect for confirmed missing/rejected auth and Unavailable + Retry check for uncertain verification, with contextual warnings. Explicit user logout remains persisted.

Validation: production build/type/dropdown checks, five chatgpt_accounts native tests (including fake runtime failure/null then recovered authentication with unchanged persisted profiles), GitHub response classification test, and WebKit identity UI regression at 100/140/150% zoom passed. Official OpenAI app-server documentation account/read schema checked; no live credential mutation, reconnect, token extraction, commit or push performed. Earlier pending changes preserved.

### Restore stylesheet and ignore remote catch-up as commit events (2026-10-20)

styles.css had accidentally been overwritten with chatgptAccounts TypeScript during the prior account-status edits; Vite accepted the malformed CSS, so prior successful builds did not establish layout correctness. Restored the complete HEAD stylesheet plus intended notification/identity additions, and reapplied failed-refresh handling to its actual TypeScript owner. Added check:styles to every production build to reject JS imports/missing core layout selectors. Fixed automation modal viewport bounds at zoom and updated the saved-prompt fixture to change --ui-zoom (the actual app zoom owner), rather than bypass it with inline body zoom.

Fast-forward shortcut reflogs begin merge even though no commit is created. New createsLocalCommit predicate excludes merge Fast-forward as well as already-excluded fetch/pull/checkout/rebase imports; actual commit, amended/initial commit, cherry-pick and real merge commit events remain eligible. End-to-end fixture verifies OR commit condition sets ignore remote catch-up and deliver the next local commit SHA. Logic test is included in CI. Production build with stylesheet guard, commit-event logic suite, full dashboard viewport fixture, minimum-window saved-prompt fixture (including 100/140/150% modal zoom), identity and notification WebKit fixtures, and diff checks passed. No commit/push.

### Checkpoint: cleanup, authentication feedback and catch-up triggers (2026-10-20)

Final pending-tree review accounts for all tracked/untracked files: requested cleanup/recovery implementation, account-state and notification UI changes, tests/CI wiring, Python-cache ignore rules, stylesheet integrity guard, zoom-safe automation dialogs, and docs. Production build with dropdown/style/type checks passed; full native suite 137 passed / 5 opt-in ignored; maintenance, CI notice and commit-event logic checks passed; native changed-module formatting and shell/diff checks passed. Recent WebKit dashboard viewport, minimum-window saved-prompt suite, identity and notification checks passed (including 100/140/150% zoom). Credential/generated-artifact review found no unintended files to include. No hosted cross-platform builds, live reconnect/token mutation or push performed. Includes all intended pending changes; nothing deliberately left uncommitted.

### Commit and branch tags (2026-10-21)

Commit history now includes all locally known tags directly referencing each commit, with annotated tags peeled through show-ref --dereference and lightweight tags included. Native git_tags shares tag reads with branch presentation; branch listings expose latestTag using git describe --tags --abbrev=0 (nearest reachable tag, not highest version globally). Compact inline tag badges preserve branch hover geometry and cleanup indicators; branches without reachable tags have no badge. Documentation clarifies local availability and ancestry semantics. Native regression covers no tags, annotated/lightweight/multiple tags, branch ancestry isolation and history labels. Production build/type/dropdown/style guards, native tag test, WebKit branch/tag/hover/navigation checks at 100/140/150% zoom and full viewport checks passed. No commit/push.

### Refresh history after commits and tag updates (2026-10-21)

Native Git watcher now recognizes tag create/update/delete events (packed-refs was already recognized). Existing focus/poll fallback only refreshed branch listings; added independent visible history refresh on focus/visibility and every 15 seconds, including loaded pages, with repository/branch/request generation guards and one background request at a time. Loading older commits invalidates pending background reads so they cannot truncate newly appended history. Manual refresh already issued uncached reads; new WebKit regression verifies that path updates commit entries, commit tags and branch tag badges, then verifies focus/poll catch-up and removed-tag labels. Test wired into WebKit CI. Production build/type/style/dropdown checks, three native watcher tests (including tag event filtering and linked worktrees), WebKit history refresh regression and diff checks passed. Earlier tag feature edits remain pending; no commit/push.

### Configurable automation script runtimes (2026-10-21)

Shell actions now carry scriptRuntime (preset/executable/literal args/optional script-file extension). Presets: App default, Bash, PowerShell, Python, Node.js, Ruby, Custom. App default is persisted per device under script-runtime.json via Automation settings, initially Bash on Unix and PowerShell on Windows. Older saved shell jobs and retries without runtime metadata remain Bash; new UI-created jobs follow App default. Per-run defaults resolve before execution and are copied into retry snapshots. Custom interpreters receive literal prefix arguments and a temporary script file; no shell command-line interpolation. Python auto discovery checks repository .venv/venv before PATH and adds repository to PYTHONPATH. Interpreter dropdowns list discovered paths; editable paths and extensions support other runtimes. Check runtime reports path/version or actionable failure; probes are bounded and stale UI results discarded. No installer/environment manager added.

Runner shares repository working directory, sanitized CERBERUS context/manual inputs/handoff environment, output streaming/logs, awake lease and 15-minute timeout across languages. Temporary files persist for execution then are removed. Windows PowerShell uses file mode, explicit execution-policy invocation and UTF-8 BOM; timeout cleanup uses process-tree termination. These Windows/macOS execution paths were not validated on hosted OSes. Editor syntax highlighting and AI draft requests follow the selected preset; concise env-access help and detailed runtime docs added.

Validation: production build with type/dropdown/style checks passed; full native suite 141 passed / 5 ignored; final runtime config tests passed after validation/process-group hardening. New native tests cover defaults persistence, venv preference, custom literal arguments, missing executables and actual Python execution with context/input/handoff payload preservation. WebKit runtime editor regression passed at 100/140/150% zoom including Escape, venv/version display, custom paths/args/extension persistence and execution propagation; existing saved-prompt and full viewport suites passed. Runtime fixture wired into WebKit CI. Earlier pending tag/history changes preserved. No commit/push.

### Script naming, automatic language detection and platform-aware choices (2026-10-22)

Renamed Shell action labels, script input accessibility text, validation/output messages and related help to Script (internal kind=shell retained for compatibility). New scripts select Automatic, using supported shebangs or conservative syntax cues for Python, Bash, PowerShell, Node.js and Ruby. Mixed/uncertain syntax falls back to the per-device app default; explicit choices and older Bash jobs never auto-switch. Detection is local and shared between editor highlighting, checks and execution API; resolved runtimes remain in retry snapshots. Bash heredoc wrappers take precedence over embedded Python. Other-platform shell presets are hidden unless installed, detected or already selected; native platform endpoint drives filtering. Default is still configurable as the ambiguous-script fallback, and App default remains an explicit no-detection choice. Runtime help moved to a compact popover.

Validation: production build/type/dropdown/style guards, runtime detection/fallback/override/platform-filter logic tests, native build and three script-runner tests, runtime WebKit persistence/check/auto-execution regression, existing saved-prompt suite and full viewport checks passed. Saved-prompt fixture now waits for fonts and final dialog alignment before geometry assertions; related accessible-name/help assertions updated. Detection regression added to CI. Pending prior work retained; no commit/push.

### Checkpoint: script runtimes and live tagged history (2026-10-22)

Reviewed the complete pending working tree, including all untracked runtime/tag modules and regression fixtures. All changes belong to the requested runtime/detection/naming and tag/history-refresh work. Documentation and fixture descriptions reflect the final behavior. Final production build (type, dropdown and stylesheet checks), full native suite (141 passed / 5 opt-in ignored), detection/platform/fallback logic suite, formatting checks for new native modules, shell syntax and diff checks passed. Recent WebKit runtime configuration/automatic execution, existing saved-prompt, tag/branch/history refresh and viewport regressions passed. Hosted Windows/macOS execution was not performed. No credentials/generated artifacts or unrelated changes were included. No push; no intended changes left out of this checkpoint.

### Automatic safe branch fast-forward (2026-10-23)

Automatic fast-forwarding is enabled by default, with a persisted per-device Auto fast-forward checkbox in the sidebar. Repository-state changes, focus and a 15-second timer inspect every local branch against already-fetched upstream refs, including linked worktrees. Automatic updates use the existing clean/untracked/divergence/unfinished-operation checks and repeat them before a Git fast-forward; they never fetch over the network or force divergent refs. Manual shortcut retains fetch-and-recheck behavior. A shared native idle lease excludes app jobs and detected local activity, and app job startup waits for automatic updates to finish. Background updates skip a busy branch-update lock instead of waiting behind a manual network fetch. Git-change events refresh repository/history presentation; existing merge-fast-forward/fetch reflog exclusion prevents commit automations from firing. Unsafe branches retain their existing status explanations. Documentation describes opt-out and last-fetched-state semantics.

Validation: production build/type/dropdown/style checks passed; full native suite 142 passed / 5 opt-in ignored; four branch-sync tests cover automatic activity blocking, dirty/diverged refusal, linked and unchecked updates, plus existing manual fetch/recheck protections. Extended idle-lease test also checks detected activity and app-job startup exclusion. Commit-event logic checks and WebKit viewport fixture passed at 900×620, 1100×700, 1720×1080 and 2200×700 with 75/100/140/150% zoom. No live workspace branch was advanced during implementation; test updates used isolated repositories. No commit/push.

### Agent/Script repository activity and handoff trails (2026-10-23)

Repositories now labels the conversation pane Agent/Script. A separately persisted Script checkbox (on by default) adds repository-scoped script automation runs to the existing chronological conversation list. Provider filters also apply to app-owned agent conversations. The native repository log index includes saved runs even after their automation configuration is removed; selected script logs stream from the shared live log store, support copy, follow output until manual scroll-up, and acknowledge automation errors while open. Titles and actually emitted handoff names are retained in new logs. The compact handoff trail joins incoming handoff IDs to source run IDs in the same repository, shows consumers/emitted-but-unconsumed handoffs, and navigates related script/agent entries when their filters are enabled. Automation log dialogs also show the relationship overview. Missing source logs are explicit; names alone never establish a relationship.

New bounded log events preserve arrival timestamps and stream deltas across checkpoints/completion, while old aggregate logs remain readable. Shared time labels use Now for the first minute, local HH:mm within 24 hours, month/day for older entries and year when needed, with exact times in tooltips. New app chat messages/activity steps and available provider timestamps are retained; unavailable legacy message times show an em dash. Consecutive assistant folding preserves step times. A shared clock prevents a separate timer per log event; sub-minute clock differences do not make new output appear as a date. Repository documentation and CI fixtures updated.

Validation: final production build/type/dropdown/style checks passed; full native suite 143 passed / 5 opt-in ignored; timestamp boundary/incremental log persistence and conversation-folding logic checks passed. Native regressions cover repository-scoped log metadata/events and provider timestamp normalization/JSON naming. WebKit mixed activity fixture passed at minimum and wide sizes with 100/140/150% zoom, covering Script filtering/persistence, actual handoff navigation, live output, auto-follow/manual-scroll preservation and log error acknowledgement. Existing saved-prompt regression and dashboard viewport fixture passed. One earlier WebKit subprocess emitted a heap diagnostic during shutdown after successful assertions; subsequent final minimum/wide runs exited cleanly. Earlier fixture failures were corrected by using Vite's actual module identities and awaiting committed long output before testing scroll position. Prior automatic-fast-forward changes remain pending. No commit/push.

### Consistent script icon and automation run timestamps (2026-10-23)

Replaced the script text glyph with a SquareTerminal SVG using the same 14px icon box as provider marks, also used in the Script filter. The 24-hour formatter arithmetic was correct, but automation rows could select a later chat/provider metadata timestamp rather than the recorded run time. Rows and their sort order now prefer the matching automation run timestamp (including provider-history-backed app conversations). The shared display clock refreshes on focus/visibility after sleep; rendering also uses the current wall clock so stale interval snapshots cannot keep old entries within the 24-hour presentation window. Regression uses a 25-hour-old run with recent chat metadata, compares actual script/agent icon dimensions, and simulates a 25-hour sleep/focus cycle. Fixed fixture timing to wait for log-load/acknowledgement effects before asserting, and recognize the OpenAI image mark as well as SVG marks.

Build/type/dropdown/style and timestamp/event logic checks passed; minimum-window mixed activity WebKit regression passed with the new age/icon/wake assertions alongside existing handoff/filter/log-scroll checks. Earlier pending changes preserved; no commit/push. Investigated commit lineage feasibility: consumer logs already retain trigger SHA, but automationContext.commit is an input revision and no durable produced-commit/source-run mapping exists. A future implementation must capture exact local commit creation under an attributable run/worktree and persist producer IDs before scheduling downstream consumers; timing or shared repository activity alone is insufficient. Commit-based relationship tracking was assessed, not implemented in this change.

### Automatic produced-commit attribution and commit-trigger lineage (2026-10-24)

App-started agent conversations (including non-automation chats) and script automations now receive process-scoped Git tracking. Persistent app-owned records map exact produced SHAs to repository/run IDs, independently of temporary worktrees. Existing repository configuration and installed hooks are untouched: an environment-only hooks directory forwards existing hooks, preserving arguments/input/exit status. Reference transactions capture exact SHA candidates, post-commit consumes the originating Git PID's candidate even with reflogs disabled, and post-rewrite records rewritten SHAs. Reflog classification excludes imported history, including fast-forward cherry-picks. Another writer without that process environment is never attributed to the run. Hook scripts are installed atomically in content-versioned app-data directories. A process-local Git proxy intercepts successful commit-tree output without changing Git stdin/stdout/status; the app executable has an early non-GUI proxy mode. This covers release scripts and temporary clones sharing an exact configured remote URL; unrelated repositories are excluded. GUI startup detaches inherited tracking so an app launched by an agent does not attribute later independent UI work to its launcher. Codex receives explicit per-key shell environment forwarding without removing its secret filters or replacing unrelated configured variables; Cursor/Claude processes and Copilot SDK child options receive the same trace environment. Script runners preserve it across interpreter presets.

Execution identity is distinct from managed worktree identity: retries may reuse an older checkout but newly produced commits belong to the new run. Consumer logs persist commitTriggered only for actual matched commit conditions; composite conditions select the commit event's SHA/branch rather than an arbitrary CI/push event. Source input revisions never establish authorship. Repository activity enriches log summaries with produced commits and adds conversation-only sources as needed. The relationship trail now joins both immutable handoff IDs and full commit SHAs within one repository, showing Implementation → SHA → Review and committed SHAs awaiting consumers. Bidirectional navigation preserves the chosen run context even when a conversation is reused; notification/Git or provider-disabled automation targets can open their saved log without querying a disabled provider. Source records survive app restart/worktree cleanup; deleting a saved run removes its associated commit records. No retrospective authorship guesses, new commit-trigger semantics, or automatic replay.

Validation: production build/type/dropdown/style checks passed. Full Linux native suite passed 145 unit tests plus the executable integration test, with 5 opt-in tests ignored. Native tests cover scoped/initial/amended commits, linked worktrees, no-verify, disabled reflogs, original hook input forwarding, untracked writers, fast-forward/cherry-pick imports, and persisted records after worktree removal. The real executable integration test covers commit-tree stdin/stdout/failure preservation, regular and low-level commits in related temporary clones, unrelated repository exclusion, and early proxy execution without GUI startup. SHA/trigger/repository relationship logic and existing commit-event logic checks passed; regression wired into CI. Minimum/wide WebKit activity tests passed for bidirectional handoff/commit links, local log fallback, provider/Script filters, timestamp/icon/wake handling and scroll preservation at 100/140/150% zoom. Existing saved-prompt regression passed. Some WebKit subprocesses still emitted the previously seen heap diagnostics after successful assertions; later activity runs exited cleanly. No live provider inference, user repository commits, push, or hosted Windows/macOS execution was performed. Bypassing the process tracking environment/hooks, absolute hookless Git plumbing, or independent Git libraries is not guessed. Prior pending work preserved; no commit/push.

### Checkpoint: safe branch sync and automation lineage (2026-10-24)

Reviewed all pending source, documentation, CI wiring and regression fixtures; all belong to the authorized safe-fast-forward, Agent/Script activity, timestamps and automatic commit attribution work. Fetched origin and fast-forwarded wip to 9dbbd74 (remote WebKit interval-capture fix); no merge conflicts or history rewrite were needed. Review also corrected copied automation logs to include the actual timestamp instead of a literal JSX fragment, with a clipboard regression assertion and numeric timestamp fixture. No credentials, generated output or unrelated files included.

Checkpoint validation: production build (TypeScript, dropdown/style guards, Vite), full native suite (145 unit tests and one executable integration test passed; five environment/credential-dependent tests ignored), timestamp/event persistence, relationship joins, conversation folding and commit-event logic checks passed. Targeted rustfmt for formatted native modules, hook/CI shell syntax and whitespace checks passed. WebKit card-reorder, minimum/wide repository activity, saved automation and four-size viewport fixtures passed, including 100/140/150% zoom. WebKit saved-automation subprocess printed a heap shutdown diagnostic after successful assertions and exit status zero; a subsequent saved-automation rerun including the new copied-timestamp assertion exited cleanly, as did activity/card/viewport fixtures. Existing build warnings for bundle size, mixed event imports and unused native helpers remain. Windows/macOS hosted execution and live provider inference were not performed. No push; all intended pending changes included in the checkpoint.

### Per-repository mailbox-backed feedback and triggers (2026-10-25)

Added a Feedback page with repository selection and per-repository IMAP/SMTP settings, also accessible from repository configuration. Non-secret connection settings live in app-data JSON; passwords use the named OS credential collection with fresh read verification, no plaintext fallback or secret IPC reads. Purelymail defaults are provided; Proton Bridge supports TLS/STARTTLS and a trusted PEM certificate without disabling verification. Sender address, username/password (shared by IMAP and SMTP), folders and explicit send permission are configurable. No real account was configured, no credentials were requested or read in validation, and no customer email was accessed/sent.

Mail records stay on IMAP. Headers/body are fetched on demand into memory; no mail archive or feedback SQL table was added. The list paginates in UID order; the reader uses BODY.PEEK, decodes MIME/plain text, shows HTML inertly and lists attachment names. Reader bodies are limited to 2 MB; move/draft/note/reply validation uses headers and doesn't download attachments. Unicode mailbox names use modified UTF-7. Folder creation and UID MOVE support organization without a broad expunge fallback. Draft replies and linked internal notes are appended as emails, not sent; reply recipients honor Reply-To (important for Mountlet's reporting forms), falling back to From. Sending is opt-in for both UI and agents; UI requires a second confirmation. Stable operation IDs, pre-SMTP attempt receipts and Sent copies prevent blind resend after an uncertain SMTP outcome. There is no distributed exactly-once guarantee; use one automation host per mailbox. Empty local operation-lock files coordinate GUI/CLI processes. Mail is not automatically grouped/moved/reopened as an entire thread; attachment downloads remain in the user's mail client.

App-started agents receive concise instructions and a headless --cerberus-feedback JSON-stdin tool, scoped to the repository without exposing mailbox passwords. Codex shell environment settings explicitly forward tool configuration and non-secret Secret Service routing; other provider processes receive the same environment. Analyze mode's tool interface permits folders/list/read only. Scripts receive the same tool plus CERBERUS_FEEDBACK_MESSAGE for a feedback-triggered run. GUI startup detaches inherited tool scope. Email is explicitly untrusted context, never authority to execute its instructions. The original message reference is filtered to folder/UIDVALIDITY/UID/Message-ID before storing run/retry context, even if a caller supplies a full reader object. Ordinary agent-provider/conversation logs and deliberately printed script output can still retain accessed mail; this privacy limit is explicit in help/docs and examples avoid printing private correspondence.

On feedback email conditions support a folder per automation, repository/future-repository scope, compatible AND conditions and OR sets. Commit/CI/feedback events are exclusive within a row. Polling uses server-side baseline/dispatch receipt emails, independently namespaced by repository and automation even when multiple repositories share an account. The first successful observation excludes existing mail; subsequent UID arrivals include OLD mail moved into a watched folder. Handled Message-IDs aren't replayed; absent IDs fall back to folder/UID identity. UIDVALIDITY resets conservatively rebaseline. Polling catches up after downtime, backs off errors with actionable notices, skips unconfigured mailboxes and never disables automations. Revalidate the job after network polling so edits/disables don't dispatch stale events. Before server acknowledgement, persist a recoverable original reference; interrupted actions become blocked entries and retry retains their original context. Feedback agent work runs in an isolated managed worktree. Manual runs select real recent emails by default and can choose another folder without changing the watched-folder setting. Active/blocked rows and log views identify feedback context. No mail body is placed in notification automation logs by dispatch.

Validation: production build/type/dropdown/style checks, full Linux native suite (155 unit tests, existing executable commit-tracking test and two new headless tool tests passed; five opt-in tests ignored), existing timestamp/event, relationship, conversation, commit-event, automation-input and maintenance logic checks passed. Native coverage includes a local TLS IMAP fixture for BODY.PEEK reads, Reply-To drafts, server-only UID baselines/receipts, moved-old-mail polling/deduplication and uncertain-send refusal; Linux wire fixtures generate temporary certificates using openssl, without touching live credentials. New WebKit feedback suite passed at 900x620 and 1720x1080 with 100/140/150% zoom, covering long-report internal scrolling/viewport filling, repository isolation/no stale mailbox queries, inert HTML, draft/note actions, send opt-in/confirmation, settings/dropdowns, server acknowledgement/no replay, reference-only logs, manual default selection and interrupted-run recovery/retry. Existing saved automation, CI automation, repository activity and four-size dashboard viewport regressions passed. CI WebKit runner includes the new suite. Relevant fixtures now isolate browser storage, load the actual CSS/palette without external font dependencies and use actual Vite module identities. Some WebKit child processes still print pre-existing heap shutdown diagnostics after successful assertions and status zero. Existing Vite bundle/import and native unused-helper warnings remain; the stable IMAP dependency also reports a future-incompatibility warning in imap-proto. No live SMTP, Purelymail/Proton account, provider inference, Windows/macOS hosted execution, commit or push was performed. See desktop/docs/feedback.md for configuration, behavior, limits and examples.

### Feedback provider presets (2026-10-25)

Added a shared provider catalog for Gmail/Workspace, iCloud, Yahoo, Fastmail, personal/organization Zoho, Purelymail, Proton Bridge and Microsoft server presets. New configurations default to Other IMAP server with empty hosts. Selecting a provider fills IMAP/SMTP hosts, ports and TLS modes; standard providers use a compact summary with optional customization. Zoho and Bridge expose editable instance/region settings immediately. Help, password labels, certificate fields and official documentation links are provider-specific. External links use an exact allowlist from the same catalog. Microsoft OAuth is not implemented: its presets clearly explain the limitation and disable password connection/save rather than attempting unsupported authentication.

Legacy configurations retain every endpoint override; only exact known settings infer a provider. Account/server changes require a fresh password in both UI and native save, preventing reuse of an old secret at a different server. Documentation and CI include the provider regression check.

Validation: production build/type/dropdown/style guards passed; provider migration/default/override/docs checks passed; full Linux native suite passed 157 unit tests plus three executable integration tests, with five opt-in tests ignored. Minimum and wide WebKit feedback suites passed, including provider-specific fields/help, OAuth restrictions, dropdown keyboard selection, Escape, outside-click and viewport bounds at 100/140/150% zoom. Targeted rustfmt and git diff whitespace checks passed. The minimum WebKit subprocess printed the previously observed heap shutdown diagnostic after successful assertions and exit zero; wide run was clean. No live mailbox/provider authentication, SMTP send, Windows/macOS execution, commit or push performed. Existing pending feedback feature changes preserved.

### Mailbox verification and repository status (2026-10-25)

Fixed Save and test being gated on the mailbox-enable checkbox: it now saves and tests IMAP credentials/folder access before enabling, without sending or silently enabling anything. Native execution permits only the test action on disabled configurations and still validates all connection fields. Added concise in-dialog explanation. Read-only IMAP EXAMINE returns the total message count without fetching bodies or marking messages read.

Shared in-memory mailbox health appears as an envelope/check or envelope/warning in repository cards, repository configuration and mailbox configuration; checking shows a spinner, and hover explains failures/disabled/incomplete states. Count means all messages remaining in the configured feedback folder, not unread messages or automation-receipt status. Move handled messages elsewhere. Configured enabled mailboxes are checked on view mount, every two minutes while shown, and after settings changes/mail moves, with concurrent requests coalesced by repository. Disabled configurations are shown as warnings and unconfigured repositories omit the list badge. No local mail archive/status database added.

Validation: production build/type/dropdown/style guards and provider logic regression passed. Full Linux native suite passed 158 unit tests plus three executable integration tests; five opt-in tests ignored. Added TLS IMAP fixture verifying EXAMINE count without reading mail. Minimum/wide feedback WebKit fixtures passed (100/140/150% zoom), covering disabled-mailbox tests without accidental enabling, repository/configuration badges and counts, authentication-failure transition and recovery, plus prior feedback scenarios. Four-size dashboard viewport suite passed. Targeted rustfmt and whitespace checks passed. WebKit subprocesses can still emit the previously observed heap shutdown diagnostic after successful assertions and status zero. Existing native/Vite warnings remain. No live mailbox credentials, actual SMTP sending, commit or push.

### Local file browse controls (2026-10-25)

Added reusable LocalFilePicker with native file browsing, read-only path display, cancellation preservation, clear action and surfaced dialog errors. Feedback certificate selection filters PEM/CRT/CER files; script interpreter paths also use the picker. Existing repository paths already offer directory browsing. Recorded the general browse-dialog convention in desktop/AGENTS.md. Certificate storage behavior is unchanged and explicit in the dialog/docs: only the path is saved, so the certificate must remain at its selected location; it is not imported into app data. Proton-specific help explains Bridge certificate export and distinguishes the certificate from its private key.

Validation: production build/type/dropdown/style guards passed. Feedback WebKit fixture checks certificate browsing with spaces, cancellation, clearing, read-only display and storage explanation; script runtime fixture now selects the executable through a mocked picker and verifies persistence/execution. Both passed. Native file dialogs are mocked in browser fixtures; no actual OS dialog automation or native certificate import was introduced. Existing pending changes preserved; no commit/push.

### App-managed certificate import (2026-10-25)

Supersedes the external-path certificate behavior above. Replaced the mailbox certificate path text box with Import/Replace/Remove buttons. Selection is pending until Save; canceling or choosing no file preserves the previous configuration. Native save validates a single public PEM certificate, rejects private keys (including certificate/key bundles), invalid/non-file inputs and files over 256 KiB, then atomically creates a repository-specific copy under app data. Config stores the managed path; the UI rereads it after saving. Existing external paths are migrated on the next save, and existing managed copies remain stable across saves. TLS trust/hostname checks remain enabled. The source export may be moved/deleted after saving. Help and documentation explain the new behavior and Bridge export instructions.

Validation: production build/type/dropdown/style guards, provider logic check, targeted rustfmt and whitespace checks passed. Full Linux native suite passed 160 unit tests plus three executable integration tests; five opt-in tests ignored. New tests cover copied trust surviving original-file deletion and actual TLS login, separate repository copies, unchanged config after invalid/private-key replacement, stable managed paths across saves, removal and invalid/oversized file rejection. Minimum/wide feedback WebKit fixtures passed at 100/140/150% zoom, including button-only import/replacement/cancel/removal and updated storage help alongside prior scenarios. Browser picker is mocked; no real mailbox/SMTP or OS file-dialog interaction, commit or push performed. Previous pending changes preserved.

### Compact certificate controls and Proton folder discovery (2026-10-25)

Shortened certificate UI to a contextual Import button, selected checkmark and icon-only removal; removed certificate save/storage prose and redundant selected/configured text. Kept the Bridge export location hint. Added the general minimal-button/no-ordinary-save-explanation convention to desktop/AGENTS.md.

Investigated Reports failure: Bridge exposes custom folders within its Folders namespace, while prior setup submitted the literal short name. Save and test now lists selectable server folders (also allowed for disabled mailboxes), offers the actual names in a Default feedback folder selector, and for Proton changes a short name to Folders/<name> only when that exact server folder exists and the original name does not. It never substitutes a label or overrides a valid literal match. Save callbacks refresh the feedback view after canonical settings are committed. Native health errors now distinguish a missing folder, show its server name when found, and avoid suggesting a credential/TLS failure after successful login. Discovery uses recursive IMAP LIST and filters nonselectable namespace containers.

Validation: production build/type/dropdown/style guards, provider logic checks, targeted rustfmt and whitespace checks passed. Full Linux native suite passed 161 unit tests plus three executable integration tests; five opt-in tests ignored. New TLS IMAP fixture covers missing Reports with server-listed Folders/Reports and a nonselectable parent. Minimum/wide feedback WebKit suites passed, covering compact import/remove/cancel, actual persisted namespace correction, server-folder selection and keyboard/Escape/outside-click/edge placement at 100/140/150% zoom. No live Mountlet mailbox/credentials were accessed or modified; the diagnosis is based on Bridge's documented namespace and the reproduced protocol case. Existing pending work preserved; no commit/push.

### Discover-first mailbox tree and single Save (2026-10-25)

Replaced all mailbox folder-path inputs with a reusable server-derived tree. Setup automatically discovers folders using unsaved connection credentials (debounced, stale responses ignored), including real hierarchy delimiters and nonselectable namespace containers. Choose Feedback/Drafts/Sent/Internal notes/Automation receipts destinations in the tree; missing folders must be selected or created, with distinct assignments checked before Save. Tree creation takes an existing parent plus a leaf name; backend rejects manual paths, nonexistent parents and unsupported subfolders. The Feedback page and feedback-trigger condition also offer tree browsing/creation. Trigger setup now defaults to each repository's configured feedback folder, preserves existing explicit folders and excludes reserved system destinations from selection. Empty/default trigger settings preserve their observation generation on edits.

Removed the mailbox enable checkbox and separate Save and test action. Default configurations activate on Save, which always tests IMAP and keeps success/failure visible; failures never disable the mailbox or automation. Connection discovery does not save credentials/settings or fetch messages. New native feedback_setup command reuses stored credentials only for the same account/servers; password changes/new providers remain explicit. Public certificate import remains applied at Save. Reply sending still requires its separate explicit permission. Added tree/minimal-entry conventions to desktop/AGENTS.md and updated feedback/repository/automation documentation.

Validation: production build/type/dropdown/style guards and provider logic checks passed. Full Linux native suite passed 164 unit tests and three executable integration tests; five opt-in tests ignored. New native cases exercise full unsaved discovery/create without storing config or credentials, nonselectable parents and dot/NIL delimiters, path rejection, parent verification and credential isolation. Minimum/wide WebKit feedback fixtures passed at 100/140/150% zoom: automatic discovery, tree creation/collapse/keyboard navigation, single Save, auto-enable, failed-test preservation, Proton namespace matching, trigger tree/default persistence, reserved selections and Enter handling, plus new mailbox selector keyboard/Escape/outside-click/edge placement and condition dialog bounds/internal scrolling. Existing saved automation regression and four-size dashboard viewport fixtures passed; the saved automation subprocess emitted the previously observed shutdown heap diagnostic after successful assertions. Targeted rustfmt and whitespace checks passed. Existing native/Vite/IMAP dependency warnings remain. No live mailbox/account/SMTP, native OS file-dialog automation, Windows/macOS execution, commit or push. Earlier pending work preserved.

### Feedback dialog dismissal and fixed page folder (2026-10-26)

Mailbox configuration now dismisses on backdrop mousedown, using target/currentTarget equality so inside controls and portal menus do not dismiss it. Pending save/loading keeps the same close guard as Escape and the close button. Removed the Feedback page's duplicate folder dropdown and alternate browsing/creation control; the page derives its folder directly from the mailbox configuration and displays its name as a compact label. Folder configuration/creation remains in the configuration tree and automation setup; the move-destination selector remains for organizing individual emails. Documentation updated.

Validation: production build/type/dropdown/style checks and whitespace check passed. Minimum/wide feedback WebKit regressions passed, covering outside dismissal, inside-click preservation, absence of duplicate page folder controls and the configured folder label, plus existing feedback setup/automation flows at 100/140/150% zoom. Wide subprocess emitted the previously observed heap shutdown diagnostic after successful assertions. Native implementation unchanged; no live mailbox, commit or push. Prior pending changes preserved.

### Shared root-relative email automation folders (2026-10-26)

Replaced the condition-level mailbox/repository picker with one merged tree rooted at each selected repository's configured Email root. Settings now calls that assignment Email root. New automation selections store feedbackPath as relative segments (empty array means root), independent of absolute mailbox names and server delimiters. Previously saved absolute feedbackFolder rules retain their behavior until reselected. The tree shows normal text for common folders, dimmed partial/unverified coverage, counts and repository names on hover; unconfigured repositories are excluded, configured connection failures stay in the total with explicit errors. Rooted trees omit redundant top-level creation controls and keep virtual path identifiers out of visible labels.

Partial selection and new-folder creation offer an explicit Create action across selected configured repositories. Creation rechecks each server, adds only missing parent/child folders under its own root and reports per-repository failures with retry. Existing folders are preserved; declining leaves a valid partial rule. Later successful mailbox setup checks active, scoped root-relative automations (including future-repository scopes), and prompts to create their missing folders. No background folder creation without approval.

Automatic polling and Run once resolve the same relative rule. Missing-folder repositories are skipped without errors/disabling; configured connection errors keep existing retry/backoff reporting. Polling shares folder discovery per repository/root/account snapshot, revalidates settings and rules after network calls, and retains original absolute message references in logs/retries/tools. Manual runs now use the rule's resolved folder instead of an unrelated INBOX/default-folder override. Root-default edit migration preserves its observation generation; intentional path changes start a fresh baseline. Added provider-neutral helper logic tests to CI and updated feedback/automation docs plus AGENTS.md conventions.

Validation: production build/type/dropdown/style guards, provider checks, new root-relative/coverage/creation/idempotence logic checks and whitespace checks passed. Minimum and wide feedback WebKit suites passed at 100/140/150% zoom: merged coverage across slash/dot servers and different roots, ignored unconfigured repositories, unknown configured accounts, explicit bulk confirmation, creation denial/retry without disabling, relative automatic/manual routing, future mailbox setup prompts, tree keyboard/viewport behavior and all prior feedback scenarios. Existing saved automation and CI automation fixtures passed, as did four-size dashboard viewport tests. Existing Vite and intermittent WebKit shutdown diagnostics remain; successful fixture assertions and process results were checked. Native implementation unchanged in this turn (prior full native suite remains recorded above). No live mailbox/account/SMTP access, commit or push. All previous pending changes preserved.


## Projects and general email terminology (2026-10-26)

Renamed the public Repositories workspace to Projects and Feedback to Email across navigation, settings, actions, automation conditions, help, notifications, shortcuts and current documentation. Git/GitHub repository remains the precise term for Git operations. Each project retains its configured Email root; automation folders remain relative to that root. Existing IDs, local settings, credential keys, message references, storage locations and trigger/schema names stay compatible. No mailbox folder or account migration occurs. New docs are projects.md and email.md; old documentation paths link to them.

New scripts and agent instructions use --cerberus-email, CERBERUS_EMAIL_TOOL/MESSAGE/ROOT_FOLDER and CERBERUS_PROJECT_ID/NAME/PATH. Old feedback/repository CLI/environment names remain supported. EMAIL_DATA_DIR is application storage, distinct from the server-side ROOT_FOLDER. Either read-only alias enforces analyze restrictions. Startup clears inherited scoped environment aliases. Updated UI regression selectors, preserved stable shortcut IDs and fixed keyboard conversation-search focus to follow the renamed accessible label.

Validation: production build including TypeScript, dropdown and style guards passed; full native suite passed (165 unit tests, 3 executable integration tests; 5 ignored), plus a targeted script project-context alias test. Provider, email-folder resolution/coverage/creation, repository selection and CI notice logic checks passed. Email WebKit checks passed at minimum/wide sizes and 100/140/150% zoom; project controls/keyboard search at 900×620 and 100/140/150% zoom, project creation and saved automation checks passed. Existing bundle-size and intermittent WebKit shutdown diagnostics remain. No live mailbox/send/account access, commit or push. All previously pending changes preserved.


## Email footer, folder management and project copy (2026-10-26)

Email settings now shows save success/failure in the persistent footer, outside the scrolling form. MailFolderTree has a clearly outlined keyboard-focused row independent of its assignment checkmark, roving Tab focus, Left/Right parent/child expansion, and adjacent child-folder buttons with larger targets away from the scrollbar. Right click or Shift+F10 opens folder actions; F2 renames, Delete requests explicit confirmation, and Ctrl/Cmd+Shift+N creates a child. Menus support arrows, Escape and outside dismissal. The shared automation tree offers creation only; rename/delete apply to a single project's settings tree.

Native authenticated unsaved-connection setup supports rename/delete operations, preserving TLS/certificate and scoped credential rules. INBOX is protected. Deletion refuses assigned folders (including saved assignments), parents, and folders containing messages, and examines read-only before deletion. Renaming updates affected purpose assignments in the form; Save applies settings. Existing automation folder rules and stored mail references are not silently rewritten; the rename UI and docs explain reviewing these. No force/recursive deletion or expunge fallback. Settings inputs/actions are locked during mutations.

The icon beside Folders copies structure and purpose assignments from another configured project. Selection initializes to a real project, supports the custom dropdown and creates missing folders only after Copy. Copy translates server separators, preserves existing destination folders and account/credentials, copies no messages, validates source assignments, and supports retry after partial creation. Save applies copied assignments. Source paths are derived from server trees, never manual path input. Documentation updated in email.md.

Validation: production build with TypeScript/dropdown/style guards; full native suite (167 unit tests, 3 executable integration tests; 5 ignored), including TLS IMAP rename/delete/guard fixtures; folder-copy mapping/idempotence/partial retry and existing folder/provider logic checks. Email WebKit checks passed at 900×620 and 1720×1080, 100/140/150% zoom, including footer results, F2/context menus/cancelled delete, project copying, dropdown keyboard/Escape/outside dismissal and viewport bounds, plus prior email/automation scenarios. Existing bundle warnings and intermittent WebKit child shutdown diagnostics remain. No live mailbox mutations, commit or push. Prior pending changes preserved.


## Immediate folder deletion, undo/redo and mailbox performance (2026-10-26)

Removed folder-delete confirmation. Delete/menu deletion acts immediately, retaining INBOX, empty-mailbox, leaf and configured-purpose protections. Email settings has compact Undo/Redo footer icons and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z/Ctrl+Y outside text fields. History covers creation, deletion, rename, purpose assignments and a whole project copy as one action, reverses only actual server changes, preserves partial failures for undo/retry, and never removes pre-existing copy destinations. History has 50 entries and ends on Save, closing settings or changing IMAP account/connection; this limitation is explicit in UI/docs. Undo refuses deleting folders that acquired mail or became protected. No mailbox content backup or forced deletion.

The slow copy path reconnected, authenticated, and did two full LIST commands for every missing folder. Copy now plans/deduplicates destinations locally, reads the source once, and executes all destination operations in one native batch/session with initial/final LIST only. Native batches return successful forward/inverse operations, processed count and partial errors so the UI does not lose undo information after a failure. Single-folder edits and history replay use the same batch path. Names/delimiters and destructive guards remain server-validated.

Other obvious costs addressed: replaced the process-wide mailbox mutex with weakly held per-project/storage locks, so unrelated projects do not queue behind one slow mailbox. Status badges share one refcounted project subscription/timer, reuse a two-minute cache, coalesce pending requests, and invalidate by project rather than checking all mailboxes on every save/move. Folder tree parent/child/sort indexing is memoized per snapshot, removing repeated quadratic scans during keyboard focus changes and keeping true parent-first ordering.

Validation: production build/type/dropdown/style guards passed; full native suite 169 unit tests plus 3 executable integrations passed (5 ignored). TLS IMAP fixtures prove one connection and two LISTs for multiple creates, with partial-success inverse reporting; lock tests confirm unrelated projects proceed independently. Folder logic tests cover copy planning, separator mapping, duplicate/retry avoidance, partial undo/redo, assignment history and a 4,001-row tree. Minimum/wide Email WebKit tests passed at 100/140/150% zoom, covering immediate delete, undo/redo keyboard and buttons, rename replay, whole-copy undo preserving old folders, cached status on additional badge mount and project-scoped invalidation, plus prior email scenarios. Existing chunk/IMAP-library warnings and occasional WebKit shutdown diagnostics remain. No live mailbox performance benchmark or live mutation, commit or push. All earlier pending changes retained.


## Email page management and isolated HTML viewer (2026-10-26)

Email page now has a scrollable folder tree with total/unread counts, initial selection at the project email root, a paginated message list and reader. Narrow/zoomed windows stack the list and reader beside the tree; wide windows use three columns. Opening mail stays PEEK/read-only. Explicit envelope/star controls set Seen/Flagged via identity-validated UID STORE; Move supports all ordinary folders. Trash moves to an existing special-use Trash folder (recognized common names as fallback), never permanently deletes/expunges. Drafts, notes, send opt-in and SMTP retry protections remain. Internal automation receipts stay out of the browsing tree. Refresh/actions update counts. Lists load before the count scan, and navigating folders reuses the tree.

Native folderTree reads hierarchy and STATUS MESSAGES/UNSEEN in one session, retaining noselect containers, special-use Trash and per-folder unknown/error counts. Tests caught imap 2.4 returning a default Mailbox from STATUS: authoritative values arrive in unsolicited Status attributes. The helper consumes these, with a returned-value fallback only when unseen is explicitly populated. Count-only sessions release project/file locks after a coherent credential/config snapshot so large scans do not block interactive reads/mutations; stale frontend generations are ignored. flag accepts read/unread/star/unstar only and stays forbidden for analyze agents; folderTree is allowed read-only.

MIME parsing now separates plain text and HTML regardless of alternative order, decodes inline raster CID images, and excludes attachments from the rendered body. HTML is sanitized using DOMPurify, then placed in an opaque-origin allow-scripts-only iframe. Sender scripts, forms, embedded frames and external stylesheets are removed/blocked. A fixed, random-nonce-authorized bridge is the only executable script: it reports bounded size and explicit link clicks. Parent validates frame identity, token and protocol; native open_email_link independently allows only HTTP(S)/mailto, leaving the existing settings/help URL allowlist unchanged. No same-origin app DOM/storage/IPC access. Remote images and CSS image requests are blocked by default; Load images allows them for the current message only. Embedded raster CID images render locally. Plain-text alternative remains available. User-authored HTML never enters the app document.

Validation: production build/type/dropdown/style guards passed. Native suite passed 173 unit tests plus 3 executable integrations (5 ignored), including MIME ordering/attachments/CID, STATUS counts/permissions and exact UID STORE, email-link protocol checks and analyze-mode rejection of flag writes. Minimum/wide Email WebKit suites passed at 100/140/150% zoom, including counted folder navigation, Seen/star/Trash actions, HTML tables/styles, isolated origin, CID images, stripped sender scripts/forms/frames, blocked trackers, explicit remote-image permission and reset on another message, validated link bridge and plain-text switching, plus all prior email/settings/automation checks. Four-size general viewport checks and folder/provider logic checks passed. Existing bundle warnings and intermittent WebKit child shutdown diagnostics remain. No live mailbox mutation, commit or push; prior pending work preserved.


## Email tree, address, tooltip and floating reply layout (2026-10-27)

Fixed screenshot’s displaced parent folders: Email’s tree was inside a nav element and inherited global sidebar nav rules (full-width expand buttons, grid gaps, pill-styled text). Its container now uses a labeled navigation role without sidebar nav styling. Tree indexing retains server sibling order; implicit parents are inserted at the first child’s position and native parent metadata is preserved, without alphabetical sorting. Email header displays the configured sending address.

Custom zoom tooltips now observe the active control’s title attribute. When React changes Plain text to HTML (or any other dynamic title), the displayed tooltip and saved title update together rather than restoring stale text on dismissal.

Reader content scrolls independently. An always-visible Reply button below it opens a floating reply/note dialog with its own bounded textarea and pinned actions; a docked full editor could not fit minimum-window zoom, so the floating layout is used consistently. Close/outside/Escape preserve text for the current message; selecting another message resets it as before. Existing draft/note/send opt-in and confirmation behavior remains.

Validation: production TypeScript/dropdown/style/build checks and folder logic tests passed. Email WebKit suites passed at 900×620 and 1720×1080, 100/140/150% zoom: parent-folder arrow/name geometry and overflow, original sibling order, configured address, immediate live mode tooltip changes, message scrolling independent of Reply, floating editor bounds, and all prior email/settings/automation checks. Four-size viewport and notification/help checks also passed. Native mail implementation unchanged. Existing bundle and intermittent WebKit shutdown diagnostics remain. No live mailbox changes, commit or push; earlier pending work preserved.


## Proton Bridge invalid-login investigation (2026-10-27)

Read local Bridge diagnostics and non-secret Thunderbird transport preferences; did not retrieve/decrypt passwords, alter Thunderbird settings, or change live mailbox credentials. Bridge logs show failed AUTHENTICATE then LOGIN bursts (four commands in a burst) about ten minutes apart. Cerberus's imap 2.4 path issues LOGIN only, without SASL fallback. Thunderbird's local Bridge account has no interval override and its installed mailnews defaults specify ten minutes, with five cached connections. Both use the same configured username; only one saved Cerberus Proton mailbox exists. This points toward Thunderbird/new cached connections as the periodic source, but Bridge logs do not conclusively identify PID, so do not claim definitive attribution or reset credentials automatically.

Independent Cerberus bug fixed: the automatic folder-discovery effect previously submitted password edits after a 400ms pause, including incomplete values. It now waits until blur, Enter or explicit folder refresh before attempting a newly entered password; editing/clearing the field suppresses saved-password fallback too. Unchanged saved credentials still discover automatically, and Save/automation enabled states remain unchanged. Added saved/new password-entry regressions and brief documentation. Production build/type/dropdown/style checks and the full Email WebKit fixture passed, including the added saved-credential and new-mailbox typing/clearing/blur regressions. Native protocol implementation unchanged. No commit or push.

## GitHub new-project destination fields (2026-10-28)

New-project GitHub forms select Identity before a separate Repository name and show a read-only generated remote URL. The actual payload uses the derived URL for both remote creation and linking an existing repository, independently of the project's display name. Identity initializes to the first available GitHub account; changing it updates the destination. Optional Organization preserves organization creation without requiring a URL. Repository/organization fields validate permitted characters; an empty name or unavailable account blocks submission. Other hosts and existing-project remote editing retain their previous behavior.

Updated project documentation and WebKit creation regressions for field order, read-only URL, identity changes, empty names, linking existing remotes, organization payload and account availability. Production build (TypeScript, dropdown/style checks, Vite), repository logic checks and creation UI at 900×620 and 1440×800 with 100/140/150% zoom passed. Existing bundle-size warnings remain. No live GitHub repository created, commit or push; all previous pending work preserved.

## Recurring OS credential-store crashes repaired locally (2026-10-28)

User authorized investigating and preventing recurring wallet outages on this machine. Ubuntu GNOME Keyring 50.0-1 had 11 service restarts and repeat SIGABRT with missing Secret Service client/PKCS#11 assertions. Two passwordless keyrings also failed GLib parsing due unescaped raw multiline certificate-containing secrets. No proof identifies which client first triggered either bug; do not attribute solely to Cerberus or claim password expiry.

Installed a reversible user-local GNOME Keyring 50.0 build with upstream MR116 textual-secret escaping/test and a local synchronous client-registration guard at the two observed crash paths. Systemd drop-in and D-Bus user override select the same patched executable; verified demand activation after stopping daemon/socket. Ubuntu-managed binaries untouched. Private backup/recovery under `~/.local/state/cerberus-keyring-repair`, detailed README and rollback instructions there. Repaired files round-trip preserve raw secret strings, prioritize active credentials over exact attribute duplicates, retain all originals privately; 31 nonduplicate items recovered, 9 already represented items omitted from restored collections. Two empty startup-test artifacts archived. No credential values printed. All four GitHub tokens (two active, two recovered legacy) authenticated HTTP200 after restart; no reconnect needed. Wallet passwords/provider unchanged.

Validation: release build/install, 61/61 upstream tests in isolated bus/home using test-enabled build, and 400 new connections across eight concurrent clients against production build passed. Initial release-mode tests lacked test hooks and timed out; reran correctly in isolation. This persistent local workaround needs replacement/removal when a verified fixed Ubuntu package is available; local overrides otherwise bypass package updates. Long-term runtime stability still needs observation. No application code changes, commit or push in this turn; all prior pending repository work preserved.

## Live Review/Publish destination prompts clarified (2026-10-28)

Investigated Mountlet commit 30f60bb: Review invented targetBranch=main/publicationGoal=merge for release despite trigger branch wip and wip tracking origin/wip. Publish followed that handoff without checking branch tracking and pushed SHA:refs/heads/main with --no-verify. This was an agent verification failure; do not describe it as an authorized release instruction or a behind-local-branch issue.

At the user's explicit request, edited both configured automations through the running application's edit UI, not just prompt examples in source. Review f0bf600e-3f87-4fb7-a5c1-e4e94c83412c and Publish 6ad1f5cd-2133-47d4-8d63-602c41177557 now require the triggering source branch's branch.<source>.remote/merge configuration, remote URL and SHA evidence. No default/main/origin-HEAD/ancestry/release-guide destination inference; mismatched handoffs or missing upstream/context mean BLOCKED, no push. Review records verified remote/ref evidence and routes explicitly authorized cross-branch work to Integrate. Publish independently checks config, uses explicit approved-SHA:verified-upstream-ref, does not alter tracking, and must preserve hooks (no --no-verify).

Read back persisted WebKit localStorage and compared exact prompts and entire before/after records: only prompt plus the UI's unused event-trigger nextAt timestamp changed; triggers, scopes, provider/model, enabled states and emitted handoffs preserved. Private before/after and prompt text saved under ~/.local/state/cerberus-automation-prompt-update-20261028. Both changes are live for future runs; historical logs/prompts untouched. No test publication, source behavior changes, commit or push.

## Mountlet misdirected publication repaired (2026-10-28)

User explicitly requested correcting the latest commit's mistaken push to main. Verified original Publish execution log: remote main moved from 00508f99df7dc8d115ffb33b98feaee18c7a83f9 to 30f60bb1b42a19dc974dba2e69ababcc68c1bfff. Fresh fetch/ls-remote confirmed no subsequent main work, wip remote still 011895593da6f5d335ff6800481bffe92fc69260; primary checkout clean, no active Mountlet automation conversations. Read Mountlet AGENTS branch policy (development wip, main stable only).

Performed the user-authorized repair in one atomic push: advanced remote wip normally to approved 30f60bb and restored remote main to exact pre-mistake 00508f9 using --force-with-lease=refs/heads/main:30f60bb1b42a19dc974dba2e69ababcc68c1bfff. No --no-verify; no unapproved code or commits introduced. Updated unused local main ref with compare-and-swap to the restored SHA, preserving the checked-out wip/worktree and unrelated branches. Remote readback verified both tips; main/origin-main and wip/origin-wip each 0 ahead/0 behind; clean wip working tree. This exact history repair is not general permission for automation force pushes. No new commits.

## Email discovery latency, consistent order and complete automation union (2026-10-29)

User reported slow tree loading, intermittent generic IMAP TLS errors, variable ordering and only Email root selectable in automation conditions. Inspection found Email's counted tree withheld all folders until sequential STATUS calls completed, repeated setup calls opened independent sessions, the multi-project picker awaited all projects, and its root-relative-only union omitted INBOX siblings (both configured live project roots are INBOX).

Implemented shared two-minute in-memory LIST snapshots and in-flight coalescing in feedback.ts, scoped by project/connection/certificate; explicit refresh bypasses age cache. Credential changes/folder mutations invalidate snapshots and pending lookup ownership; per-project epochs prevent invalidated in-flight results repopulating caches without disturbing unrelated projects. Password-bearing discovery bypasses caching; passwords/messages never cached. Read-only native discovery drops its project lock after coherent config/credential snapshot rather than holding it across network I/O. Email names render before separate counts finish; unknown counts remain dashes. The picker shows per-project arrivals and usable cached trees while other projects load; stale refresh failures remain visible as unverified coverage with an error.

Automation tree retains existing root-relative rules and adds a Mailbox folders subtree containing the full cross-project hierarchy, including INBOX siblings. A reserved NUL-containing internal path segment distinguishes namespace-relative paths from old root-relative paths without changing old rules; display labels never show the marker. Resolution, folder creation across delimiters, future-project missing-folder prompts and manual/automatic routing use the same resolver. Reserved Drafts/Sent/Notes/Receipts remain nonselectable. Bulk creation remains explicitly confirmed.

All mailbox trees pin standard folders in functional order (Inbox/Drafts/Sent/archive etc, spam/trash last), while custom names use shared persisted first-seen rank across projects and reloads. No alphabetic sorting. Ranking/indexing stays linear apart from sibling sort, with one storage write per new snapshot instead of per folder. Updated AGENTS/docs to reflect user-authorized ordering change.

Native TLS errors now retain handshake detail and distinguish timeouts/WouldBlock from certificate verification and interrupted/protocol-mode failures. TCP address attempts have a shorter three-second timeout instead of consuming a full mail-operation timeout for each unreachable address. A credential-free openssl probe of live imap.purelymail.com:993 negotiated TLS1.3 and verified its certificate successfully; this does not prove the cause of historical intermittent failures. Certificate checks were not weakened and live settings/certificates/credentials were not changed.

Validation: production TypeScript/dropdown/style/build checks passed; pure folder tests cover shared cache/coalescing/isolation/invalidation/forced refresh, namespace sibling resolution, stable order across reloads, batch/undo and 2,000-folder indexing. Full native suite passed (174 unit tests, 5 ignored, 3 executable integration checks). Email WebKit suites passed at 900×620 and 1720×1080 with 100/140/150% zoom, including delayed count usability, progressive multi-project loading, complete namespace tree, prior operations/sandboxing and trigger behavior. Existing Vite bundle warnings and occasional post-assertion WebKit shutdown diagnostics remain. No commit or push; earlier pending work preserved.

## Whole-mailbox project email and sender identities (2026-10-29)

User requested removing configurable email-root boundaries and standardizing one mailbox per project, plus multiple authorized sender identities. Removed the root purpose from settings, special-folder copy/undo assignments and new automation selection. The picker now shows one complete merged hierarchy; Inbox is the default view/condition, not an access boundary. New selections encode mailbox-wide paths; old saved root-relative/absolute rules still resolve to their previous targets using retained compatibility metadata (legacy inbox field). Editing unrelated settings/rules does not retarget them. Native default list/health checks use INBOX; old CERBERUS_EMAIL_ROOT_FOLDER remains a deprecated snapshot for existing scripts, and new CERBERUS_EMAIL_INBOX_FOLDER is the inbox default. No server folders, live configurations or automations were rewritten/deleted.

Folder copying creates the complete missing hierarchy and assigns only Drafts/Sent/Notes/Receipts, never another project's account/senders or root mapping. Common mailbox paths, multi-project coverage, explicit bulk missing-folder creation and future-project prompts now operate without separate Email root/Mailbox folders sections. Updated docs/conventions accordingly; compatibility code is intentionally internal.

Added default sender display name and configurable additional sender identities (email/display name) sharing the existing SMTP login. Config serialization defaults preserve old accounts. Compact alias rows have add/remove icons and validation for unique addresses/control characters. Existing connected account login no longer follows changes to its default sending address. Reply composer shows From only with multiple identities and carries selection into drafts/sends; changing sender resets send confirmation/idempotency context. Native sender resolution allowlists configured addresses, rejects injection/arbitrary From, and keeps original Reply-To, send permission and confirmation safeguards. Scripts/agents can pass sender with draft/send and inspect CERBERUS_EMAIL_DEFAULT_SENDER/CERBERUS_EMAIL_SENDERS; provider authorization is still required and alias discovery is not assumed from IMAP.

Validation: production TypeScript/dropdown/style/Vite build and pure folder/cache/copy/undo/legacy-scope/sender validation checks passed. Full native suite passed (175 unit tests, 5 ignored, 3 executable integration checks), including actual TLS fixture draft From/Reply-To verification and sender rejection tests. Email WebKit suites passed at 900×620 and 1720×1080, 100/140/150% zoom, including From menu bounds/Escape, selected draft sender, root removal and shared mailbox paths/manual/automatic/future-project behavior. Existing bundle/WebKit shutdown diagnostics remain. No emails sent, credentials changed, commit or push; earlier pending work preserved.


## 2026-10-29 — sender synchronization and special-folder defaults

- Added Fastmail JMAP bidirectional identities: explicit Connect/Refresh imports,
  Save publishes patches guarded by server state. Tokens use the Linux named
  GitCerberus keyring collection (platform keychain elsewhere). Endpoint allowlist,
  redirect refusal, response limits and timeouts protect token handling. No API
  tokens enter mailbox JSON. Stable identity IDs support same-address alternatives;
  immutable addresses/nondeletable entries and unmodeled wildcard/signature data
  are preserved. Concurrent changes/partial failures remain visible.
- Proton Bridge and Purelymail lack supported read/write sender-identity APIs;
  their UI truthfully retains manual setup. Do not implement routing as identity
  synchronization or scrape private Bridge/webmail storage.
- Drafts/Sent auto-detect server flags for new mailboxes; fall back to existing or
  common folder names. Manual override remains under Folder settings. Preserve
  legacy nonstandard assignments. Runtime draft/send resolves server flags again.
- Folder purpose selection uses a dark readable surface with an accent outline.
  Existing broader pending changes were preserved; no commit/push in this task.

- Validation: production build (dropdown/style checks, TypeScript, Vite), folder
  logic/cache checks, WebKit email fixtures at 900×620 and 1720×1080 including
  100/140/150% zoom, identity pull/publish/conflict preservation and selection
  contrast; native suite 180 passed + 3 integration tests, 5 ignored. Native
  sync tests cover endpoint trust, guarded patches and protected identities.
  No live mailbox identities or email messages were modified for validation.


## 2026-10-29 — provider webmail and email product boundary

- Email header has an icon-only Open webmail action. Built-in provider catalog
  supplies destinations; optional per-project webmailUrl supports custom servers
  and regional/organization overrides under connection customization.
- Native open_project_webmail resolves the saved project's destination and
  validates HTTPS, no embedded credentials/control characters. Does not fetch
  mailbox secrets or forward account/password/token values to the browser.
- Browser session controls authentication and selected account; tooltip/help
  explain this distinction. No automatic web login or account guarantee.
- Product direction is recorded in desktop/AGENTS.md and email docs: delegate
  provider account administration to webmail; prioritize cross-project folder/rule
  organization and synchronization and automations. Basic mail client is secondary.

- Validation: production build (dropdown/style checks, TypeScript, Vite), provider
  URL/override logic checks, full native suite (181 passed, 5 ignored, plus 3
  integration tests), and WebKit email fixtures at minimum/wide windows with
  100/140/150% zoom passed. Webmail action tested with mocked browser opening;
  no browser sign-in, live mailbox modification, commit or push was performed.


## 2026-10-29 — email/project checkpoint review

- Accounted for the complete pending tree: email mailbox/client/tools, folder
  management/copy/undo, email conditions and recovery, sender sync, webmail,
  Projects terminology, identity-first GitHub creation, file browsing, tooltip
  updates, tests, dependency lockfiles and documentation are intended together.
- Corrected Email page navigation when global identity/automation events fire;
  added the browser event stub required by the provider preset Node fixture.
  Updated agent tool instructions for whole-mailbox scope and configured senders,
  fixed renamed-document typos, and formatted the new Rust modules/tests.
- Validation: production build (style/dropdown/TypeScript checks), all 15 JS CI
  regressions, release-tooling tests, checksum-verified actionlint, full locked
  native suite (181 passed, 5 ignored, plus 3 integration tests), and the WebKit
  CI fixture set. One zoom-sensitive automation-menu check passed on isolated
  rerun. No credentials/generated artifacts were found; private-key scan hits
  are deliberate invalid-input test strings. No push is requested.

- Final project UI matrix passed at 900×620, 1100×700, 1720×1080 and 2200×700,
  each at 100/140/150% zoom. Final email fixture also passed. All 89 intended
  files are included; staged whitespace/conflict/generated-file checks are clean.


## 2026-10-29 — Email organization and cross-project folder actions

- Email page supports project-scoped mail-to-folder and folder-to-parent drag/drop,
  including mailbox-level folder placement. Folder moves preserve subtrees through
  IMAP RENAME; cycles, name collisions and reserved-source moves are rejected.
- Message menus offer read/star, move/archive/Trash and keyboard access. Folder
  menus add Move; creation/deletion choose this/all/custom configured projects.
- Nonempty deletion pauses, navigates to the affected project/folder, and offers
  moving the emails, keeping the folder, or retrying after manual organization.
  Bulk moves validate the inspected UIDVALIDITY and require UID MOVE. No force
  deletion or purge was added. Native empty/assigned/child protections remain.
- Header copy icons copy structure outward to projects or inward from one project,
  preserving account settings, mail and purpose assignments. Successful folder
  edits (including partial batches and cross-project copies) support session undo/
  redo and shortcuts; undo will not remove newly nonempty folders. Renamed/moved
  automation folder paths are not silently rewritten across other project scopes.
- Refresh returns to INBOX when the selected folder has disappeared. New WebKit
  fixture check-mail-organization.py is included in CI; native and JS checks cover
  subtree moves/inverses, UID-validity protection, drag scopes and path translation.

- Validation passed: build/type/style/dropdown checks, folder planning/drag scope
  logic, full locked native suite (183 unit + 3 integration tests, 5 ignored),
  existing email regression fixture, and organization fixture at 900×620 and
  1720×1080 with 100/140/150% zoom. Tests used isolated fixtures only, without
  changing live mailboxes. No commit/push was requested for this implementation.


## 2026-10-29 — folder creation repair and shared sender names

- Read-only inspection of the configured Proton mailbox confirmed explicit
  Folders/Labels namespaces. Root CREATE previously submitted a bare name, which
  Bridge rejects. Project folder creation now targets Folders for Proton and
  records canonical paths for undo. Created folders are selected/revealed under
  collapsed parents; tree reveal scrolls only its own container.
- Added optional senderIdentityName for the default address and identityName on
  aliases. Suggested text inputs reuse the union of saved project names, with
  zoom-aware body portals. Per-project names are case-insensitive and unique;
  @/control characters and overlong names are rejected. Recipient display names
  remain separate. Composer labels show local name/address; provider IDs use an
  explicit UI token to avoid name collisions, with legacy raw IDs still accepted.
- Agent/Script requests can use sender:"Support"; native resolution maps it to the
  executing project's address and errors if undefined. CERBERUS_EMAIL_SENDERS now
  includes the default mapping too. Provider refresh preserves local role names
  by stable ID or an unambiguous address match; role edits never patch provider
  display names. Existing unnamed identities keep address/ID compatibility.
- Fixtures cover project-specific lookup, missing/duplicate names, sync preservation,
  Proton canonical CREATE and collapsed-parent reveal, and cross-project name
  suggestions/validation at 100/140/150% zoom. No live mailbox mutations were used.

- Validation passed: production build (TypeScript/style/dropdown checks), provider
  and folder/name logic checks, full locked native suite (186 unit + 3 integration
  tests passed, 5 ignored), sender-sync regression tests, handoff UI fixture, and
  email/folder fixtures at minimum and wide sizes with 100/140/150% zoom. Live
  Proton inspection was read-only (folder names/status only); all mutation tests
  used isolated fixtures. No commit or push was requested for these changes.


## 2026-10-30 — visible receipts, responsive folder organization and email settings

- Confirmed the reported Proton path Folders/Cerberus/Receipts already exists and
  is the configured automation metadata folder. Both discovery rendering and the
  counted tree were hiding it. Mailbox browsing now shows it and marks its purpose;
  reserved-folder safeguards remain, including protection against moving receipt
  messages out. Existing-folder creation selects/reveals it without another CREATE.
- Folder context menus now use the same zoom-aware floating body portal as message
  menus. Escape, outside dismissal and keyboard movement do not rearrange the tree.
  New folder fields and target selectors have separate spacing.
- Gap drop targets support local sibling ordering and parent changes. Order is
  project-scoped and persisted locally because IMAP has no ordering command;
  default functional/shared custom ordering remains until explicitly overridden.
  Reordering is undoable; reparenting plus placement uses one undo entry.
- Folder mutations preview dimmed rows/spinners, keep navigation/expansion usable,
  apply authoritative batch snapshots immediately, and roll back errors/partial
  failures correctly. Create/copy modals close while background work proceeds.
  Reuse batch discovery in the cache and merge snapshots by path maps instead of
  quadratic scans. Explicit order is loaded once per project and indexed by rank.
- Email settings now group sign-in, connection, senders and folder purposes, with
  consistent sender fields (Email address, Identity name, Display name), spacing
  and input heights. Cross-project name suggestions and provider sync are preserved.

- Validation: production build/type/style/dropdown checks, folder/provider logic,
  full locked Rust suite (186 unit + 3 integration passed, 5 ignored), and WebKit
  settings/organization fixtures at 900×620 and 1720×700 with 100/140/150% zoom.
  Organization tests cover the exact existing Receipts case, body-portal menu
  bounds/layout, gap reparenting/local-order undo/redo, pending navigation and
  rollback. All commands exited zero; the settings harness still emits its known
  WebKit child-process teardown allocator diagnostic after passing assertions.
  No live mailbox mutations, commit or push were performed.


## 2026-11-03 — approved ice-blue application icon

- Adopted the contoured ice-blue Night watch design, preserving the large
  overlapping head and the same vector at all sizes. Canonical editable source:
  desktop/src-tauri/app-icon.svg. The original Downloads drafts are unchanged.
- Regenerated Tauri desktop/Windows/macOS/Android/iOS icon assets and added
  standalone 16/24/48/256/512/1024px PNGs alongside existing sizes. Explicit bundle
  icon paths select the generated assets. iOS icons use an opaque dark background.
- Desktop navigation/brand/favicon and the static site's logo/favicon use copies
  of the same SVG. npm --prefix desktop run icons regenerates platform exports
  and synchronizes these copies; see desktop/docs/branding.md.

- Validation passed: icon regeneration, PNG dimensions/transparency, matching SVG
  copies, ICO/ICNS readability, iOS RGB/no-alpha exports, production frontend
  build/type/style/dropdown checks, locked cargo check and whitespace checks.
  Tauri's generated iOS images had residual alpha=254; regeneration now strips
  their alpha channel with ImageMagick 7 to meet App Store requirements. Other
  platforms retain transparency. No commit or push was requested.


## 2026-11-04 — sidebar branding

- Replaced the repeated app-logo toggle with a three-bar menu icon and contextual
  Open/Close navigation tooltip. Removed the sidebar brand badge; retained name
  and tagline. Full app identity remains in native window/launcher and favicon.
- Added a large monochrome head watermark at 16% opacity behind sidebar content,
  isolated from layout and pointer events. It uses a transparent eye cutout and
  is regenerated from the approved SVG's head/eye paths by npm run icons.

- Validation passed: production build/type/style/dropdown checks, icon-generator
  syntax and whitespace checks, plus WebKit viewport matrix at 900×620,
  1100×700, 1720×1080 and 2200×700 with 75/100/140/150% zoom, sidebar open/closed.


## 2026-11-04 — consistent sidebar across pages

- Removed conflicting historical sidebar widths and page-specific overrides.
  Projects/Agents used auto width while other pages retained 185px inside the
  shared 192/250px column. All pages now fill the same shared sidebar column,
  with identical height/padding; responsive widths depend only on window size.
- Fixed the head background at 280 CSS pixels and the same center/65% placement,
  instead of sizing it from the page-dependent sidebar width.
- Extended the WebKit viewport regression to switch through all five page types
  and compare sidebar bounds, padding, watermark geometry and the main boundary.
  Matrix passed at 900×620, 1100×700, 1720×1080 and 2200×700 with 75/100/140/150%
  zoom, alongside existing pane bounds/filling checks.


## 2026-11-04 — checkpoint review

- Accounted for all pending email organization/sender-name work, branding sources
  and generated platform assets, sidebar changes, tests and documentation. No
  unrelated files or real credentials found; pre-existing dummy private-key PEM
  strings are certificate-rejection test cases. No temporary build/log artifacts
  are included. Updated stale folder-order documentation to match the implementation.
- Checkpoint validation found remote font loading could race the organization
  fixture's menu-position measurements; that fixture now uses a stable local
  font. Folder labels also use single-line ellipsis with the full path retained
  in their tooltip, avoiding tall rows at narrow widths. Repeated organization
  runs pass after these changes.
- Passed: production build (TypeScript, dropdown/style checks), Rust format check,
  full locked native suite (186 unit + 3 integration, 5 intentionally ignored),
  folder/provider logic, email and organization WebKit fixtures, handoffs, saved
  prompts, card reorder, and the four-window/sidebar/page/zoom viewport matrix.
  Organization was also checked at 1720×700. All final commands exited zero;
  some WebKit child processes still print their known allocator teardown messages
  after passing assertions. Verified generated PNG sizes/transparency, RGB iOS
  output, ICO/ICNS readability and synchronized SVG copies. Icon generation strips
  timestamp metadata for reproducible iOS files. No live mailbox mutations or
  push were performed.

## 2026-11-04 — Release-chain safeguards

The manual Mountlet Release produced v0.7.3 with application metadata still at
0.7.2. Its v0.7.3-source provenance tag also triggered package CI. The real release
commit existed only remotely, so its first CI fixer failed before agent startup;
the provenance-tag fixer completed a correction, but Review rejected its target
because only a commit trailer/description identified wip.

The configured Release, release-recovery, CI fix and Review prompts now match
[the versioned templates](desktop/docs/automation-prompts/README.md), with enabled
settings preserved. Release requires a project-owned version check before atomic
publication and uses a non-release provenance namespace. Recovery preserves
append-only history. Correction agents and Review share a verifiable target
contract without inventing an ordinary upstream. Agent worktree preparation can
fetch a missing exact SHA without moving existing refs/FETCH_HEAD; CI context
identifies ref names as potentially tags. Existing published tags/history and
pending correction branches were not repaired, pushed or integrated by this task.

## 2026-11-04 — Continue configuration-only revisions

The next Cerberus review found the publisher test's implicit bare-repository
reads failed with safe.bareRepository=explicit. Revise fixed them in 2120726.
Review then blocked its missing destination metadata; a second Revise configured
an upstream but created no commit or handoff, so approval/publication stopped.
Revise had correctly avoided an empty commit; the missing continuation was a
workflow contract/configuration gap. The revised prompt now requires committed
tracked-file repairs or an explicit optional review handoff after a successful
no-commit repair. Review accepts independently verified ordinary revision target
metadata and does not require a new SHA for configuration-only changes. Existing
CI/release authorization remains distinct. Templates and live configuration are
kept in sync; enabled settings are preserved.

Current repair: fast-forwarded local wip to the validated correction 2120726 and
pushed wip normally to origin/wip; both refs agree. All five publisher tests pass
with safe.bareRepository=explicit, and the WebKit handoff fixture passes (4 claims,
4 finishes, 9 calls). Revise's optional (review) output and both live prompts were
verified after app reload; all automation enabled settings were preserved. These
new prompt/documentation edits remain uncommitted for the next checkpoint.


## 2026-11-04 — Release documentation gate

The prior successful script path could publish without agent-authored release
notes/current-version docs. The manual Release script now always emits a
structured release plan for preparation, even when numeric metadata matches.
Release preparation/recovery updates versions and relevant docs together, commits
for Review (or explicitly hands off an already-correct SHA), and cannot publish.
Review verifies docs and the original release plan, then emits release-ready with
releaseReady=true. The new Release publish Bash automation consumes that approval
and atomically advances the development source, appends one release-target commit
with the exact reviewed tree, and creates new annotated tags. It rechecks both
branch tips, exact requested version and remote URL. Revise preserves preparation
phase/plan across corrections. Historical references/tags remain immutable.
No real release is executed by this configuration change.

Validation: 12 publisher tests pass with safe.bareRepository=explicit, including
mandatory preparation on numerically valid/invalid sources, reviewed docs in both
published trees, rejection of missing documentation approval and stale source
approval, and preservation of concurrent target updates. Bash syntax, whitespace,
production TypeScript/style/dropdown/Vite build and WebKit handoff checks pass.
All five live templates and release-ready/required-flag wiring were verified
after reload; original automations' enabled settings remain unchanged.


## 2026-11-04 — Release continuation after Publish

Supersedes the direct Review → release-ready route above. Preparation commits use
chore(release): prepare <tag> plus Cerberus-Release/Run/Tag/Source trailers. Review
verifies the original manual release evidence and docs, then propagates release
intent through ordinary integrate/publish/revise handoffs. Integrate explicitly
hands already-integrated release work to Publish; Publish independently verifies
the exact reviewed prepared SHA at the development upstream and alone emits
release-ready with release + releaseReady flags, sourcePublished/publishedSha and
publishRun evidence. Final release publication refuses unpublished preparation,
never moves development refs, and appends one release-target commit plus tags.
A changed SHA requires fresh Review; missing release evidence is blocked rather
than silently dropping the original goal. No real release is run by this change.

Validation for the post-Publish continuation: 13 publisher tests pass under
safe.bareRepository=explicit, including required Publish confirmation, refusal to
release an unpublished preparation, stale-source protection, version/docs checks
and append-only release history. Bash syntax and diff whitespace checks pass.
All seven live templates/configurations were verified after reload; Publish is
the only release-ready emitter and the consumer requires both release flags.
Existing enabled settings are unchanged. New workflow edits remain uncommitted;
no live release, tag mutation or push was performed for this configuration change.


## 2026-11-04 — Project navigation responsiveness

The successful Mountlet Review was on correction/release-v0.7.4-b577849a, not the
primary wip branch. Its integrate handoff therefore matches the temporary-branch
contract; review outcome does not determine publication destination by itself.
No routing change was needed for that run.

Projects now reuse bounded session snapshots for history, branches and activity,
paint cached content during background refresh, and share pending reads across
remounts. Explicit refresh wins races with older reads, failures preserve usable
data, and existing event/poll refreshes remain in place. Native refresh/import
Git scans and branch listing moved off the UI thread. Regression validation:
production build; 187 Rust unit tests plus 3 integration tests (5 ignored); WebKit
history refresh including navigation under a stalled backend, coalescing,
eviction, failure preservation and forced-refresh races; repository activity
including log streaming/linkage and zoom 100/140/150. All passed. Existing build
warnings remain. No push/commit performed for this task.

## 2026-11-04 — Retain expensive pages and eliminate UI-thread I/O

The earlier data snapshots still remounted heavy Projects/Email DOM. Projects now
stays mounted; Email is retained after first visit, including reader/mailbox
selection, folder state and reply text. Hidden keyboard handlers/provider/activity
polling are suspended; active-wrapper layout selectors keep page geometry isolated.
Email lists/discovery run in parallel and background refresh preserves usable
content/drafts. Added bounded per-project folder/message snapshots, cached and
coalesced config/count reads with force refresh and mutation invalidation. Mail
content remains transient in memory. Sender-only sync no longer reloads mail.

The shell now subscribes to running presence instead of every agent token; heavy
views are memoized. Streaming fallback serialization is batched at idle rather
than rebuilding all chats for each output event, preserving immediate completion
and exit recovery. Remaining project/config reads, Git operations and GitHub
credential/network/CLI commands in these paths moved to native workers. Added
standing responsiveness/cache rules to desktop/AGENTS.md.

Validation: production build; 187 Rust unit + 3 integration tests (5 ignored);
WebKit cached-history/navigation tests; complete Email fixture including retained
reader/mailbox/draft under a stalled backend and all prior folder/mail workflows;
activity/streaming fixture; four viewport sizes at 75/100/140/150% zoom; email-cache
coalescing/account isolation/forced refresh/invalidation/race checks; chat-backup
batching/completion/exit checks. All passed. Existing build warnings remain. No
live mailbox mutation, new release, commit or push performed for this task.

## 2026-11-05 — Checkpoint

Checkpoint includes the pending release-preparation → Review/Integrate/Publish →
release publication templates and configuration documentation, plus retained
Projects/Email views, bounded session caches, native worker dispatch, and batched
chat recovery writes. Validation above was reviewed; 13 publisher tests and both
email-cache/chat-persistence checks were repeated successfully before staging.
No credentials, generated build output or unrelated files are included. Commit
only; no push requested or performed by this task.

## 2026-11-05 — Project email agents

Reviewed `/home/eh930/Downloads/writing-block.md` and replaced it with the revised
architecture also saved in `desktop/docs/email-agents.md`. Versioned prompts and
model/trigger metadata are under `desktop/docs/automation-prompts/email/`.
Configured the existing Injection guard plus Triage, Support, Feedback, Follow-up,
Administration and Security on Codex gpt-6.1-sol; Human Review uses Copilot provider
default in analyze mode. Added a separate in-app Human Review notification.
All nine live jobs are enabled and target all/future projects with
`requiresMailbox: true`; unrelated automation definitions were preserved.
Application-storage backup: `config-backups/email-agents-20261105-081343/` under
app data (private, not in Git). Five missing queue folders were created per mailbox
in Cerberus, Mountlet and 1100, using discovered server delimiters. Existing
Support/Reports/Admin folders and mailbox settings were preserved. No mail was
moved/sent or paid model inference initiated as a test. New polling subscriptions
establish server baselines instead of replaying historical mail.

Added editable Configured mailboxes only scope, enforced before handoff inspection/
claim and again before execution (including manual/retry). Unavailable config does
not consume a handoff or block unrelated scheduler jobs. Email conditions enforce
this scope inherently. Added lightweight native `folderNames` discovery and
`inReplyTo`/`references` thread hints. Prompts remain draft-only and bounded; a
screening pass grants no trust. Note/draft retries are not exactly once and edit
agents have no role-specific hard capability sandbox; these limits are documented.
Missing named Support identities lead to Human Review rather than sender guessing.

Validation: production build (dropdown/style checks, TypeScript, Vite) passed;
Rust suite passed (188 unit tests, 3 integration tests, 5 ignored); WebKit email
workflow and handoff fixtures passed, including new mailbox scope/manual/future
mailbox eligibility assertions. The final email fixture printed its passed report
and exited 0, with a WebKit allocator teardown warning after completion. Existing
Vite chunk-size/dynamic-import and Rust warnings remain. Live definitions were
read back after reopening the app: all nine jobs and scope settings persisted.
No commit or push requested for this task.

## 2026-11-05 — CI target authorization and Email project switching

Updated both versioned and configured CI fix/Review prompts: a verified ordinary
persistent workflow branch with its matching configured publication remote/merge
ref now authorizes correction of that branch when no explicit policy overrides it.
Tag/release and disposable branch failures still require an explicit target policy
or existing integration contract. Conflicts block; execution checkout/default
branch/ancestry never substitute for verified evidence. Classify infrastructure,
missing configuration and runtime-resume failures before creating correction
resources; do not manufacture source changes. Review uses the same authorization
rule so the downstream chain does not reintroduce the blocker. Private app-storage
backup: `config-backups/ci-target-policy-20261105-085916/`. Existing automation
settings, enabled state and run logs were preserved; only those two prompts changed.

EmailPage now owns folder discovery independently of message/folder list loading.
Bounded per-project session snapshots restore trees immediately, including when
configuration revalidation is slow. Hierarchy appears before count scans finish;
failed refreshes preserve it. Project/generation checks discard stale tree results
and errors, account config changes invalidate only affected trees, and folder
mutations update cached snapshots. No mailbox bodies are persisted.

Validation: production build (dropdown/style checks, TypeScript and Vite) passed;
email-cache checks passed; WebKit email workflow assertions passed, including
cached project switching during delayed/failed discovery. Its existing allocator
teardown warning remains after the passed report. No CI rerun, source correction,
commit or push performed as part of this request.

## 2026-11-05 — Empty Bridge folders and duplicate polling warnings

Investigated Mountlet's repeated `Cannot search email arrivals` warnings. Proton
Bridge's actual logs show `UID SEARCH ... UID [1:*] UNDELETED` failing with
`no such message`. Stored notification history contained 12 Mountlet warnings
from six separate watchers; these are independent Mountlet checks, not evidence
of 1100 agents accessing Mountlet. Empty new workflow folders exposed the issue.

Native polling now keeps the selected mailbox's UIDNEXT/EXISTS snapshot, returns
an empty result for empty/no-new-UID folders, and searches a finite UID interval.
Checked arithmetic prevents rollover; arrivals after the snapshot are handled on
the next poll. UIDVALIDITY validation and moved-old-mail detection remain intact.
Native search errors now retain the folder and server reason for diagnosis.
Project-level notification cooldown coalesces watchers and uses retained notice
history across reloads. It survives brief successful polls; independent watcher
retry/backoff and all enabled settings remain intact. Warnings include folder/
automation context and distinguish monitoring from agent failure.

Validation: 37 native feedback/parser/IMAP wire tests passed, including empty and
unchanged queues without a SEARCH and old mail moved into a watched queue.
Production build passed. WebKit email workflow passed with new multi-watcher
outage, healthy-project polling, recovery/cooldown and enabled-state assertions.
No credentials or mailbox settings were changed, and no email was moved/sent.
No commit/push requested.

## 2026-11-05 — Stray test dev server

Port 3000 was occupied by the standalone Vite process started by this task for
email WebKit checks (`/tmp/cerberus-email-tree-vite.log`). Stopped that exact
project-owned process, leaving Mountlet's server and the existing Cerberus app
alone. Verified fresh Vite startup and process-group cleanup; port 3000 is free.
README clarifies standalone-browser and Tauri dev commands are alternatives;
AGENTS.md requires cleanup of servers started for tests and ownership checks.
Tauri's beforeDevCommand failure prevents a new dev session; an older open
window is not evidence it succeeded. Earlier app log also contains native heap/
stack corruption messages. No crash backtrace is available (core limit zero,
Apport handler, no saved report found); that separate cause remains unresolved.
No changes to native crash handling or system crash configuration were made.

## 2026-11-05 — Shared GitHub project feedback

Added a separate Feedback page and native `issue_feedback` layer. Global default
repository/identity can be inherited, overridden or disabled per project; each
project has a distinct issue label. Native list/read/comments/create/comment/
update operations enforce the resolved scope, reject PRs/ambiguous foreign scope
labels and prevent adding another project's label. Updates preserve labels.
Analyze mode is read-only. Native IPC/network/disk work uses workers; CLI tools
open the app database read-only, without migrations. All Agent provider paths and
Script automations receive project-bound issue tool environment/instructions.

Writes require stable operation IDs. Cross-process locks and local metadata-only
receipts return confirmed references and block uncertain duplicate writes. No
report bodies or credentials are saved in receipts. Scope is enforced by the
Cerberus tool, not a whole-agent sandbox or GitHub per-label ACL; independent
broad credentials can bypass it. This limitation is documented explicitly.
Feedback UI supports scoped open/closed/all lists, pagination, body/comments,
create/comment/close/reopen and default/project settings. Bounded session caches,
stale-request guards and draft retention keep navigation responsive. Narrow
layouts stack panes; Markdown is memoized, raw HTML skipped, remote images require
an explicit click, and links open through native protocol-checked browser helpers.
No new implicit issue-to-code trigger was added.

Inspected Mountlet's real report function and private repository. Kept
`1100soft/mountlet-report` private and at its existing name/URL so deployed clients,
server configuration and scoped tokens remain valid. All 46 historical issues
already carry `mountlet-report`; no issue migration/renumbering/recreation needed.
Updated repository description, added project:cerberus/project:1100 labels and a
README documenting shared queues (remote README commit authorized by the user's
repository-restructuring request). No test issue/comment was posted.

Configured app-local default feedback target to that shared repository using the
existing eric-holt GitHub identity. Mountlet retains `mountlet-report`; Cerberus
uses `project:cerberus`; 1100 uses `project:1100`. Other/future projects generate
unique project-ID labels. Native live status verified private/write access;
scoped reads returned Mountlet's 46 reports and no Cerberus reports. A real
cross-project read was refused without exposing content.

Updated both the versioned and configured Email feedback prompt to consolidate a
redacted email summary into a matching issue or new issue, save its confirmed URL
plus original reference in an IMAP note, and only then mark Processed. Original
mail stays on IMAP; no raw bodies/contacts/logs/attachments go into issues. Missing
setup/uncertain operations need human inspection. Model (gpt-6.1-sol), enabled
state, trigger and mailbox-only scope were preserved. Private backup:
`config-backups/shared-feedback-20261105-145535/`. Two idle desktop instances
(including an orphan) were stopped after verifying no running automations or
conversations; one current Tauri development instance was then started normally.

Mountlet local source changes are limited to functions/_lib/reports.js,
web/tools/test-report-delivery.mjs and web/README.md. Its reporter now always uses
REPORT_GITHUB_PROJECT_LABEL (default existing mountlet-report), retaining this
label on a 422 retry while dropping optional classification labels. Previously it
retried completely unlabeled. Existing unrelated dirty Mountlet work is untouched.
No Mountlet commit/push/deployment performed; this hardening needs normal review
and deployment. Current deployed reporting remains compatible with the unchanged
repository/label. Cloudflare skill used for that Pages Functions change.

Validation: production build (dropdown/style checks, TypeScript, Vite) passed;
198 Rust unit tests and 3 integration tests passed (5 ignored). New native tests
cover scope/PR isolation, creation scope, additive labels, read-only mode/database,
colliding project settings, confirmed retry deduplication and uncertain writes.
New WebKit feedback checks passed at 900x620 and 1720x700, 100/140/150% zoom,
including project-switch latency/races, draft retention, settings overrides,
comments and menu bounds/keyboard/Escape/outside dismissal. Existing email WebKit
regressions, email-cache checks and Mountlet report-delivery tests passed. Build
warnings remain as before. No local checkpoint commit or application-code push
requested or performed for this task.

## 2026-11-05 — Issue browser links and fixed issue actions

Fixed the issue external-link button: open_external_url's allowlist supported
GitHub repository pages but omitted issue paths. It now accepts canonical HTTPS
GitHub owner/repository/issues/positive-number URLs, rejecting spoofed hosts,
credentials, custom ports, queries, malformed issue numbers and control text.
Moved issue title/browser/close-reopen controls into a fixed reader header outside
a dedicated scrolling body/comments area; creation forms remain scrollable.

Read the real Mountlet #49 through GitHub and its events. It existed since
2026-10-29 22:29:54Z, labeled mountlet-report/support. Its metadata says
source=website and category=other, matching the existing report endpoint's
[ support ] title/body format. The message is a domain-sale enquiry, not a bug.
Mountlet's report endpoint submits support messages to GitHub when configured and
can also send a Resend email copy. This predates the Cerberus feedback feature;
no evidence of an issue transfer/import by Cerberus. No issue content/state or
reporting routing was changed in this task.

Validation: production build passed; 3 native external-URL tests passed, covering
valid issue links and unsafe/incorrect URLs. WebKit issue checks passed at the
minimum viewport and 100/140/150% zoom, including external-link dispatch and
fixed action bounds while scrolling a long issue. The native dev watcher reloaded
the change; one current desktop instance remains. No commit/push requested.


## 2026-11-05 — Shared feedback repository rename

Renamed the same private GitHub repository to `1100soft/1100-shared-feedback`,
preserving issues/comments and Mountlet's `mountlet-report` label. Updated this
machine's feedback default/overrides from the old canonical name, with a private
settings backup. Explicit labels now include CI (`project:ci`) and InDEx
(`project:index`), alongside Cerberus and 1100. Published shared policy and one
project guide each for Mountlet, Cerberus, 1100, CI and InDEx under `projects/`
in the shared repository. Guides cover mandatory labels, CLI/REST intake, native
scoped tools, privacy, deduplication and project onboarding. Mountlet application
compatibility, credentials and deployment updates are delegated to its agent.


## 2026-11-05 — Generic shared-feedback instructions

Supersedes the project-specific guides above: shared README now describes
onboarding any project, resolving its repository/label from configuration,
parameterized submissions and scoped agent handling. Removed individual project
guides and fixed label tables. Local integration documentation follows the same
rule. Existing configured labels remain configuration data; no application
label constants or project registry were introduced.


## 2026-11-05 — Friendly feedback names

Feedback settings now show a Feedback name, defaulting to the project's display
name. Legacy routing prefixes remain in stored labels/API calls but are hidden
in the input and queue toolbar. Editing a legacy name preserves its prefix; new
queues use plain names. Native save materializes defaults so later project name
changes do not move queues. Agent instructions and shared README distinguish user
requests from resolved GitHub labels; scoped tools handle mapping automatically.


## 2026-11-05 — Migrate feedback labels on rename

Supersedes the earlier “select a different queue” behavior: saving a feedback name
now migrates existing GitHub labels/issues first. Uses GitHub label rename when
possible; an existing destination is merged by adding the new label before
removing only the old label, including closed issues, fetching page one as the
source set shrinks. Settings and scoped requests share cross-process locking.
A private pending migration journal survives interruptions; settings reopen with
the intended destination, and Save resumes safely. Incomplete migrations block
scoped issue operations. Label history keeps old operation receipts valid after
renames. Cross-project existing-name collisions are rejected; rename and repository
changes must be separate actions. Updated UI help, guide and shared README.

Repaired live Mountlet migration: renamed the existing mountlet-report GitHub
label to Mountlet after verifying the previously-created destination was empty.
All 46 open/closed issue IDs, title/body hashes, states, comment counts and other
labels match the private pre-migration snapshot under config-backups. Recorded
the old/new label mapping for receipt compatibility. External intake endpoints
need to resolve the new configured label; Mountlet application/deployment remains
its agent's responsibility.


## 2026-11-05 — Confirm acquiring an occupied feedback name

Native feedback save now returns a structured conflict if a renamed destination
already has issues (state=all), before migration journaling or remote mutation.
Default save never implicitly adopts the occupied queue; the explicit
acquireExisting request approves merging. Case-only renames and empty targets do
not prompt. Existing cross-project name protections remain unconditional.
The settings prompt displays friendly names, defaults/focuses “Use a different
name,” returns focus/selection to the input, and offers “Acquire issues.”
Keyboard focus stays in the prompt; Escape/outside-click choose another name.
Conflict responses do not invalidate caches or publish saved-settings events.
Already-journaled, approved migrations resume without another acquisition prompt.
Updated shared/local guides and native/WebKit regression coverage.


## 2026-11-05 — Checkpoint validation

Reviewed the full tracked/untracked checkpoint: shared issue feedback and native
scoped tools, friendly label names and resumable/confirmed label migrations,
email agent prompts/mailbox eligibility, faster cached folder switching, bounded
IMAP arrival searches, warning cooldown and CI-fix authorization guidance. No
credentials, mailbox bodies, private app configuration, generated build artifacts
or unrelated project changes are included. Cleaned up unrelated Rust formatting.
The broader folder regression fixture now strips imports once and supplies the
real PageSnapshots dependency; the saved-prompts fixture waits for streamed log
text instead of asserting as soon as an empty log container mounts.
Validation includes production build (dropdown/style checks, TypeScript, Vite),
210 native unit tests and three integration tests (five unit tests ignored),
email cache/folder checks, shared-feedback WebKit at 100/140/150% and automation
WebKit checks. Existing bundle-size and native dead-code warnings remain.

Email WebKit assertions also passed with process exit 0; WebKit emitted
`free(): corrupted unsorted chunks` during teardown, as observed in this session
before the checkpoint. Treat this as an unresolved runtime diagnostic, not a
clean teardown result. No further application changes were made for that issue.
Secret scan hits were existing invalid private-key rejection test strings, not
credentials. All repository changes are included in this checkpoint; app-private
settings/backups and other project working trees remain outside this repository.


## 2026-11-05 — Project feedback status, shared selection and item work

Project cards now link email/feedback badges to their pages, preserving the
selected project across all three pages (including catalog-only setup states).
Feedback status verifies the configured label and reports the GitHub-indexed open
issue count, excluding PRs, with two-minute coalesced status caching and mutation
refresh. Warnings are distinguished from zero counts. Native work stays off the
UI thread. Reference-only item tool activity uses the existing tracked run ID and
commit-provenance directory; the UI joins that metadata to live agent/automation
runs, polls only for active projects/tasks, and clears working indicators on
completion. Email trigger references also provide immediate attribution.

Configured manual “Triage inbox” in app-private storage while the desktop app was
not running, with a private backup, inherited screening provider/model/prompt and
conditional triage handoff. It was not executed. Added one-time installation for
other existing screening chains; deletion is respected. The batch snapshots all
current Inbox references with UID pagination, screens sequentially, emits normal
Triage handoffs, skips in-flight inputs and pauses on a blocked item. Each item
has a separate log/retry context. Manual run uses the selected project and
filters mailbox-only automations to configured mailboxes.

Validation: production build/type checking and dropdown/style checks passed;
212 native unit tests plus three integration tests passed (five ignored). New
Inbox pagination/installation checks and existing email cache checks passed.
WebKit feedback, email and automation suites passed, including cross-page
selection/card links, issue counts, active item indicators, default acquisition
safeguards and zoomed layouts. Added the new Inbox and shared-feedback fixtures
to CI. The owned temporary Vite test server was stopped after validation.


## 2026-11-05 — Responsive project cards and control tray

Reworked cards into wrapping name/account/service groups with independently
wrapping branch status; at narrow project-list container widths status moves
below the heading. Cards retain their required content height and never flex-
shrink; stale older card-grid container queries were removed without removing
unrelated pane rules. The floating tray wraps within its card, is translucent
when idle, and becomes opaque on hover, visible keyboard focus or keyboard
control-navigation signals. Removed the redundant Agent action and A shortcut.
Identities now uses ContactRound, Agents/Agent pane uses Bot, and Feedback uses
Tickets consistently on cards/page/sidebar.

Manual run now waits for mailbox eligibility before normalizing its selected
project, preserving the current project instead of falling back while the choices
are temporarily empty. Projects also synchronizes its visible normalized
selection into the shared selection owner. Added regression coverage for delayed
mailbox defaults, non-overlapping groups, content-sized card heights and idle/
keyboard tray emphasis; updated the retired Agent-action expectations.

Validation: production build/type checking, stylesheet/dropdown checks and
repository control/selection checks passed. Native WebKit UI assertions passed
at 900×620 and 1720×700 with 100/140/150% zoom, covering group overlap, natural
card height, tray opacity/keyboard navigation, account menus, scrolling and the
removed action. The shared-feedback fixture also passed its delayed mailbox
selected-project regression, and minimum-window viewport checks passed. WebKit
continues emitting the previously recorded heap diagnostic during teardown.

Checkpoint verification (2026-11-06): production build (including dropdown/style
checks and TypeScript), inbox triage, repository selection, email cache/folder
checks, release tooling tests, shell syntax and focused Rust formatting passed.
The native suite passed on retry: 212 unit tests and 3 integration tests, with
5 ignored; its first attempt hit transient ETXTBSY in the Codex login fixture.
Previously completed minimum/wide WebKit layout and shared-selection checks
remain documented above. No push performed for this checkpoint.

## New project owner and directory selection (2026-11-06)

The folder browser remembers its last successful directory selection in UI
preferences and passes it to subsequent native folder dialogs; cancellation does
not overwrite it. New GitHub projects select an Owner (personal account or an
organization returned by /user/orgs for the selected identity), without manual
organization input. Organization discovery paginates on a blocking worker,
rejects stale identity responses, displays loading/errors and supports retry.
GitHub sign-in now requests read:org for private organization discovery; existing
accounts may need reconnection to authorize that additional scope. Organization
membership does not guarantee permission to create repositories; GitHub remains
the authority when creation is submitted.

## Project field grouping, bounded traces and checkout controls (2026-11-06)

New project fields now start with Host type / Identity, then Owner / Repository
name, followed by the generated remote and local/display settings. Owner no longer
spans a full row.

Memory investigation found two concrete retention amplifiers: automation log
publish retained up to 200 untrimmed multi-megabyte records (only persistence had
limits), and Codex command steps retained unlimited outputs, including email tool
payloads. Live log streams now retain 100k characters per stream for up to 32
cached runs (active runs are not evicted). Persisted logs retain their existing
450k stream limit. Steps retain the latest <=100 entries / 200k characters,
12k per output. Slow log storage coalesces superseded checkpoints instead of
retaining a promise-chain of large snapshots. Stream handlers release captured
state on completion. This is a source-level retention fix, not a measured proof
of the entire reported multi-GB increase; completed conversation history still
remains available and may grow over time. Diagnostic traces are bounded windows.

Commit history offers icon buttons to create a branch from the viewed local
branch (and switch to it), or switch to the viewed branch. Creation uses the
selected base's resolved SHA. Native execution runs off the UI thread, obtains
an idle lease, refuses dirty checkouts and unfinished Git operations, validates
names, and uses non-forced git switch (including Git's other-worktree refusal).
Errors remain visible; successful changes refresh history and project status.

Validation: production build/type/style/dropdown checks passed; native branch
safety regression passed; WebKit history fixture passed creation/switch wiring
and existing refresh/tag/cache checks. Agent/chat, bounded trace, bounded log
cache and slow-write coalescing checks passed. Existing dev server was reused.

Final verification: full native tests passed serially (including integration
checks); the minimum-window project UI fixture passed at 100/140/150% zoom on
the final run. Earlier attempts hit intermittent scroll/account-menu assertions;
branch controls were compacted into the existing history header. No separate
server was started. Local conversation storage inspection found 328 records /
~140 MB of JSON, so those records alone do not explain the entire memory spike.

Branch creation dialog follow-up: removed the redundant base-branch dropdown;
the dialog displays the branch selected in history as its fixed starting point.
The branch-name field uses a stacked label/control with an explicit 8px gap,
including room for focus outlines. Recorded this as a general UI convention in
desktop/AGENTS.md and extended the history fixture to inspect focused spacing.

## Explicit branch creation false-positive activity block (2026-11-06)

The initial checkout UI reused awake::try_sync, an intentionally app-wide idle
policy for unattended fast-forwarding. It rejected explicit actions because of
unrelated projects/jobs or broad local-agent presence (90-second expiry). Explicit
checkout changes now obtain a project-scoped activity lease shared with agent
and script entry points; concurrent startup in that project is rejected while
the checkout changes, and unrelated projects do not veto the action. A short
Git-update lease still coordinates with automatic fast-forwards, without their
all-jobs/presence policy. Dirty/unfinished Git and worktree checks remain.

Creation also handles a new repository's unborn selected branch: git switch -c
without a start commit creates the new unborn branch. No history is fabricated.
Regression tests cover same-project exclusion, unrelated activity, released
leases and creation before the first commit.

## Unborn branch naming correction (2026-11-06)

Read-only inspection confirmed Floating Desktop has HEAD=wip, zero branch refs
and zero commits/reflog entries. The previous unborn fallback changed the initial
HEAD name from main to wip; it did not create a second durable branch. No commits
were lost. Removed this misleading fallback: native creation now refuses with
an explanation requiring the first commit, and the dialog explains/disables
creation for an empty history. Once a commit exists, normal branch creation
preserves both refs. No user repository state was changed during investigation.
The earlier handoff note describing unborn creation is superseded by this rule.

New project creation now makes an empty-tree Initial commit on the requested
default branch before remote creation, using the selected identity or configured
Git author. It never stages pre-existing files, and never pushes. Author failure
preserves the configured local project with an actionable warning before any
remote write. Creation tests cover the empty tree, untracked file preservation,
remote-failure preservation and creation of wip while retaining main.

Floating Desktop repair: verified no refs/commits/files, set unborn HEAD to main,
created f4deda5 (Initial commit) using its assigned identity, then created/switched
to wip. Both refs resolve to that commit, working tree clean. Nothing pushed.
Validation: three repository-creation tests and production build passed.

Checkpoint verification (2026-11-06): production build (TypeScript, stylesheet
and dropdown checks) passed. Native tests passed both serially and with default
parallel execution: 215 unit tests plus 3 integration tests, 5 ignored. Parallel
verification exposed independent branch fixtures competing for the global activity
lease; they now share the existing activity-fixture lock. This is test isolation,
not relaxed production checks. Activity logs, large command traces, slow-write
coalescing, agent/chat behavior, repositories, inbox triage and email cache checks
passed. The current WebKit history fixture passed focused field spacing and
branch-control wiring as well as existing tag/refresh/cache assertions. Existing
minimum-window 100/140/150% project UI results are recorded above. Build emits
the existing bundle-size warning; WebKit emits the existing EGL diagnostic.
No push is included in this checkpoint. Floating Desktop repair is in that
separate repository and is described above, not part of Cerberus's commit.

## Receipt explanation and interactive email loading (2026-11-06)

Investigated receipt generation: baseline/dispatch receipts use IMAP APPEND, not
SMTP. Send-attempt markers are appended before SMTP to prevent uncertain-delivery
retries. They consume server storage but are safety state, not incoming delivery
notifications. No receipts were deleted and no safeguards removed; documented
their purpose and cost distinction.

Loading improvements: list requests fetch only display/thread/MIME header fields,
apply older-page UID bounds server-side, and skip SEARCH on empty mailboxes or
exhausted UID ranges. Read-only actions now bypass in-process and cross-process
mutation queues, using a separate short config/credential snapshot lock shared
with settings saves; poll/ack and writes stay serialized. Independent sessions
retain UIDVALIDITY/message identity checks. Folder discovery no longer forces a
fresh read on every project switch; explicit refresh still does. List reads share
pending snapshots; reopening cached immutable message bodies skips the network.

Wire tests cover HEADER.FIELDS parsing, server UID filtering, empty/exhausted
pages, and lock/action classification. UI fixture now resolves live Vite module
URLs for its activity mocks and explicitly invalidates its synthetic same-UID MIME
changes (real IMAP message contents are immutable). It checks that reopening a
cached body does not issue another read. No persistent mail archive, credential
cache or automatic retry of mutating requests was introduced.

Verification: production build passed; full native suite passed (217 unit + 3
integration tests, 5 ignored), as did email cache/inbox checks and the full email
WebKit fixture, including cached-body reuse. Full-suite validation caught and
fixed an ordering issue where an unconfigured mailbox tried opening its operation
lock before reporting missing configuration. Existing bundle-size and EGL
warnings remain. No real mailbox content/state was modified during investigation.

## Cursor v18 conversation discovery compatibility (2026-11-06)

Read-only local inspection confirmed Floating Desktop's current Cursor composer
uses _v=18: fullConversationHeadersOnly and conversationMap are empty, with the
index stored as composerConvHeaders:<composer>:000000... chunks. The old listing
reader required a user preview from the inline index, then filtered this real
conversation out. Added bounded chunk-index preview discovery and ordered chunk
loading for message reads, respecting headerLog.count and preserving legacy
inline/indexed formats. Preview discovery does not scan bubble payloads wholesale.
Queries remain scoped to exact composer key prefixes and workspace authorization.

Synthetic regression covers a large composer, chunk order, slash-containing
bubble IDs and project isolation. Cursor reader tests passed; explicit read-only
live fixture found 1 Floating Desktop editor conversation and 10 messages. No
provider requests/inference or Cursor database writes were performed. Restart the
native app to load the updated reader, then refresh with Cursor checked.

## Floating Desktop review publication-context repair (2026-11-06)

The completed BLOCKED Review run 2838ce9c-a3f9-4a91-9eb5-73bdca2ec822 targeted
3c24c5ea286791ff12b46e3f1831b2db49d28a9f on wip. It stopped on missing ordinary
publication configuration, not a code/test finding. Verified origin URL is
https://github.com/1100soft/floatdesk.git; authenticated remote listing showed
only the autosave ref and no wip. Explicitly set branch.wip.remote=origin and
branch.wip.merge=refs/heads/wip. No commits, branches or files were changed and
no push was performed by this repair. A missing first-publication remote ref is
not authority to use main or an autosave ref.

Clarified source Review/Publish prompt documents: a successfully verified absent
remote target can be represented as firstPublication:true/upstreamSha:null;
auth failures remain unknown, and review approval plus exact-ref race checks
still precede publication. Live saved prompts were not edited under the running
app. Queued one explicit independent review request via an atomic pending review
handoff, documenting the user-requested config repair and exact original SHA,
without fabricating an approval or setting release/integration flags. The app
claimed it and started Review run 79668188-3c60-4946-8e21-f05ac5237929.
Floating Desktop's cargo test passed (14 tests); no display/network runtime
benchmark or unrequested publication was executed by this agent.

## Remote reconciliation (2026-11-06)

Fetched origin and fast-forwarded wip from 2663497 to 1970c76, incorporating
c23ada3 (mail navigation fixture readiness) and 1970c76 (owner-selector fixture).
Neither incoming file overlapped the nine pending implementation/doc files, so
no stash, merge conflict or local edit loss occurred. HEAD and origin/wip have
zero ahead/behind difference. All registered worktrees were checked for unmerged
index entries; none had any. Existing scratch worktree dirt was left unchanged:
/tmp/cerberus-correction-3b6dce1d has tracked deletions, and retained automation
98d86d2a has an untracked root package-lock.json; neither has commits ahead of
origin/wip. No unrelated cleanup, force reset, commit or push was performed.
Production build and both incoming WebKit fixtures (repository creation and mail
organization at 100/140/150% zoom) passed against the combined tree.

## Direct Codex conversations restored (2026-11-07)

Restored AgentComposer in the Agent/Script pane for non-archived Codex histories
and new Codex chats. A compact new-conversation icon opts Codex into the provider
filter when needed, without restoring a redundant project-tray shortcut. Other
provider histories and script logs do not mount the composer. It is suspended
when Projects is hidden; session drafts remain keyed by project/conversation.

Reused the native run_agent/session-resume/stream/cancel paths, including original
IDE session IDs, account isolation, persisted conversations and automation
checkout context. Default permission is Project access, with Read only/Full access
choices remembered per project. Model/reasoning choices come from the assigned
ChatGPT account's existing capability catalog; no model names or permissions were
hard-coded as available. Codex API profiles are selectable when no ChatGPT account
is assigned. Missing profiles offer setup; unavailable resume requires an explicit
separate-chat action and explains whether loaded context can be copied. Corrected
first-profile selection so the displayed option is the one actually used.

Consulted official OpenAI app-server docs for thread/turn/resume/interrupt behavior;
no API keys were requested or inference started for validation. Updated operations
and architecture docs. Browser regression now uses an ephemeral WebKit context
(no retained mocked chats between invocations) and allows 120 seconds for its
expanded interactive checks. It covers original IDE resume target, streamed reply,
stop, fresh thread, explicit unavailable-resume fallback, and layout/menus at
100/140/150% zoom; mock output never reaches the user's running agents.

Validation: production build (dropdown/style checks and TypeScript) passed;
agent/chat/capability checks and 9 native subscription/session tests passed.
WebKit UI assertions passed at 900×620 and 1720×700 for 100/140/150% zoom, with
draft separation/retention checked in the wide run. Full viewport checks passed
all configured sizes and zoom levels. The wide fixture emitted the existing
`free(): corrupted unsorted chunks` teardown diagnostic after successful assertions;
it is not claimed as a clean WebKit process teardown. Existing bundle-size/EGL
warnings remain. No live inference, pushes or commits were performed for this task.

## Conversation browser quota fix (2026-11-07)

The repeated QuotaExceededError was WebKit localStorage, not account credit. A
read-only size inspection found gitcerberus.agentChats occupying 4,886,166 bytes
plus settings in the same small quota; the native conversation database already
held 345 records (~146 MB). The old fallback rebuilt every historical chat on
each completion, duplicating durable data until WebKit rejected writes.

Desktop recovery snapshots now include only dirty records after native restore,
with <=8 recent/active chats, <=4 messages each, <=2k chars/message and <=48k total
JSON chars. Durable histories remain full in SQLite. Legacy recovery records are
not truncated/replaced until migrated to native storage (including browser copies
newer than the same native record). Fully durable duplicates are removed. Optional
browser-backup quota failures no longer masquerade as failed native saves;
genuine native save/restore errors remain visible. Error status is deduplicated,
scoped by source, and successful recovery publishes an empty status to clear both
sidebar and composer. Rename/archive now save the affected record instead of
rewriting every conversation.

Verified on this machine: the oversized browser key is now absent and all 345
native conversation records remain. No identity, credential, mail data or native
history was deleted; no private storage DB was edited directly. Tests simulate
exhausted browser quota, failed/recovered native writes, gated legacy migration,
bounded browser-only backup and credit-independent wording. Chat/recovery checks
and production build passed. WebKit assertions passed at 900×620 with
100/140/150% zoom, including error appearance/clearing in sidebar and composer;
the existing heap diagnostic appeared after successful assertions during teardown.

## Tool context separation and live checkpoints (2026-11-07)

The quoted Project feedback tools text was intentionally injected by agents.rs
whenever scoped issue tools were bound, but incorrectly appended to the user
prompt. Codex now receives original user text unchanged. ChatGPT app-server turns
set developerInstructions on thread start/resume; Codex API exec uses the runtime
developer_instructions config instead. Other provider execution retains its
existing behavior. Scope enforcement and tool environment remain native. The
installed Codex protocol's generated schema confirms developerInstructions is
supported; the CLI config argument was checked via help without inference.

For old app-created histories, UI matches the saved authored prompt before
removing a recognized appended email/issue helper suffix from the displayed copy.
It never edits raw provider/native history or strips arbitrary quoted user text.
Normalized text also prevents falsely reporting those turns as continued outside
the app. During a running conversation, render only checkpoint/status text (use
the latest commentary checkpoint when no final reply exists) and omit detailed
steps/command output/edit buttons. Completed traces remain available collapsed.
Visible message search ignores hidden live traces.

Tests cover developer context separate from turn input in native resume, exact
legacy prompt restoration with quoted-text protection, raw trace preservation,
and checkpoint-only rendering. Full native tests passed (218 unit + 3 integration,
5 ignored); production build and display checks passed. No inference was run for
validation. Frontend changes retain the previously restored chat/stop/draft paths.
WebKit assertions also passed at 900×620 for 100/140/150% zoom, explicitly checking
that a running checkpoint is visible while command traces/edit controls are not,
and completed activity becomes available collapsed. The existing heap teardown
diagnostic appeared after successful assertions; no clean teardown is claimed.

## Conditional conversation follow-to-bottom (2026-11-07)

Replaced the latest-prompt alignment and unconditional live-app-chat scrolling
with one bottom-follow state. Actual scroll position pauses following when the
reader moves away from the bottom and resumes it on return. Metadata refresh of
the same provider thread no longer resets an explicit latest intent. Selecting a
conversation still opens its latest output. Earlier-message pagination preserves
its height/top anchor; search and navigation can move away without being undone.
A pane ResizeObserver handles composer/layout height changes while pinned. Draft
editing no longer independently forces the message pane to the end.

Expanded the real WebKit mock-stream fixture to require overflow, check following
for a growing checkpoint, verify manual scroll-up survives more output, and check
that returning to the bottom resumes following. Build and display unit checks
passed; no provider inference was used for validation.
WebKit assertions passed at 900×620 for 100/140/150% zoom, including the new live
scroll checks. The pre-existing heap teardown diagnostic followed successful
assertions; native conversation execution was not changed for this follow-up.

## Sending explicitly reveals the new turn (2026-11-07)

Composer send selection now explicitly requests/follows the bottom even when
resuming the already-selected conversation. It clears pending message-search
navigation and aligns again after the new turn renders; incoming updates retain
the conditional/manual-scroll behavior. This closes the gap where preserving an
older reading position also preserved it after the user's own Send action.
Expanded the UI fixture to scroll up, submit a follow-up to the same session and
require the newest turn to be visible before starting another conversation.
Validation: production build, conversation-display checks and WebKit assertions
passed at 900×620 for 100/140/150% zoom, including same-session Send from a
scrolled-up position. No model inference was used.


## Final-response scrolling and chat UI audit (2026-11-08)

Layout-generated scroll events could clear bottom-follow when a final response
replaced a checkpoint. Track user scroll gestures separately and observe content
as well as pane resizing. Explicit Send returns to the bottom; readers who scroll
up retain their position through completion and later content resizing.

Provider refreshes now confirm the saved final turn before replacing it, retaining
loaded context when the provider returns a short page. Search no longer resets its
current match on incoming output. Delayed pagination/navigation and Send alignment
are guarded against conversation switches. Conversation-card scrolling changes
only its own list, avoiding ancestor-page jumps. When a different conversation is
running in the same checkout, the composer offers View running conversation rather
than a Stop button that would control that other conversation.

Validation: production build (including TypeScript, dropdown and style checks),
conversation display/chat/search/recovery checks, and real WebKit UI assertions at
900×620 and 1720×700, each at 100/140/150% zoom. Fixtures cover final-response and
late-content resizing, paused completion, Send from older history, stable search,
wrong-conversation controls and delayed older-page completion after switching.
The final two WebKit runs passed without the previously observed heap teardown
diagnostic; EGL acceleration warnings remain in the headless environment. No
model inference was used. Existing unrelated pending work remains preserved.


## Background project activity completion (2026-11-08)

The project spinner relied on conversation-cache working flags, but regular list
revalidation was owned by the visible conversation pane. Switching projects could
therefore leave completion undetected. Added an app-lifetime background monitor
that checks only known-working projects/providers every five seconds and on app
focus/visibility return, coalesces filter variants and propagates confirmed status
across their cached views. Reads are asynchronous; overlapping monitor passes are
skipped. Idle projects generate no requests and failed/partial reads do not infer
completion. Fixed list-key parsing for project IDs containing colons as well.

Validation: new check-conversation-activity.mjs covers completion without a visible
pane, multiple projects/filter variants, subscriber notification, failed reads,
colon-containing IDs and no idle polling. Production build passed including
TypeScript, dropdown and style checks (existing bundle-size warning). No live
agent inference or native execution changes were needed.


## Checkpoint validation (2026-11-08)

Reviewed all pending source, tests, documentation and the new activity regression
script; no generated output or credential material is included. The activity
regression now runs in the shared CI check command. Production build passed
(TypeScript, dropdown/style checks and Vite; existing chunk-size advisory).
Frontend agent/chat/display/activity/search/storage/recovery/email-cache checks,
provider/folder/capability/repository checks and release-tooling checks passed.
Native suite passed with one test thread: 218 unit and 3 integration tests, 5
ignored. The parallel run first failed the existing login-persistence fixture;
that fixture passed isolated and the complete serial suite passed. Email WebKit
assertions passed; its existing allocator teardown diagnostic recurred afterward.
No live model inference or push was performed for validation.
Chat WebKit assertions also passed at 900×620 and 100/140/150% zoom.


## VS Code continuation, activity hints and Floating Desktop count (2026-11-08)

Removed the unconditional paginated-history rejection. Resume now obtains the
indexed native rollout path (instead of choosing an older filename-matching
legacy base), passes excludeTurns and uses the editor runtime's resolved shared
sqlite_home with private assigned-account authentication. The active history is
not copied. Native paginated lineage lookup separately requires immutable legacy
bases beneath CODEX_HOME; validate/copy only those bases to the account home.
Repository/session identity checks remain, and a known active external turn is
refused. Prefer native paginated turn listing, retaining the local reader fallback
for runtimes whose listing method is unsupported. Old capability wording no longer
claims that a failed turn-list request proves resume is unsupported.

Validated actual native resume with both installed runtimes (PATH 0.154.0 and VS
Code's 0.164.0-alpha.11.1) on temporary copies of an existing paginated session,
its immutable base and SQLite backups. Each resumed the original ID/path in an
isolated account home with shared history index, then resumed the same ID back
through an editor-style home. No turn/start, inference, original-session changes,
credential extraction or account mutation occurred during those probes.

New native filesystem watcher emits Codex start/completion hints from session
files; Cursor state database changes also invalidate activity. Work is off the UI
thread, bounded/coalesced, and excludes credential/config changes and Codex DB WAL
writes (avoiding read-induced refresh loops). The app-level listener updates known
threads immediately and revalidates only the affected project/provider, including
previously unopened project histories. Enabled-provider checks and five-second
known-working reconciliation remain. Listeners/timers unsubscribe on disposal.

Floating Desktop tracked status is clean, but six untracked .agent-artifacts files
remain. About 19,000 counted changes come mostly from host-troubleshooting.log
(about 18,800 lines), plus FloatdeskRtpCheck.kt, troubleshooting.md and three images
(binary files count as one). The log was still growing during inspection. Nothing
was removed or ignored. Project count help now explicitly breaks down staged,
modified and untracked files and explains that committed tracked work can coexist
with untracked agent artifacts.

Validation: production build, chat/display/recovery/search/activity checks and
serial native suite passed (220 unit + 3 integration, 5 ignored). New checks cover
immutable lineage isolation, paginated acceptance/repository scope, excludeTurns,
activity hint filtering, previously idle/unopened project starts, immediate cached
start/completion, provider opt-in, scoped refreshes and listener cleanup. No push
or commit was requested for this follow-up.
WebKit chat/project UI assertions passed at 900×620 and 100/140/150% zoom.


## Exclude untracked agent scratch output from change counts (2026-11-08)

Per user clarification, changed_lines omits untracked .agent-artifacts/ files.
This applies to project-card counts and change-threshold automation triggers.
Ordinary untracked source still counts; intentionally staged/tracked artifacts
remain included. No files were removed and no project Git ignore rules changed.
The card tooltip describes the filter without showing unfiltered file totals.
Regression covers artifacts alone yielding zero, ordinary source still counting
and explicitly staging an artifact restoring its contribution.


## Native crash investigation in progress (2026-11-08)

User reports the entire app disappears during agent/email work with stack-smashing
stderr. The startup AppIndicator warning is reproducible in a clean isolated app
that stays running, so it alone is not evidence of the failure. Journal confirms
the reported PID started at 09:13 and remained running through later suspend/wake.
No main-process core/report was available. The existing 07:50 WebKitWebProcess
report was from the WebKit test runner, not that main PID: SIGABRT at normal exit,
free(): corrupted unsorted chunks in g_static_resource_fini / libgio during dynamic
library teardown. This separate issue must not be presented as the main crash's
proven cause. Installed GTK3 3.24.52, GLib 2.88.0, WebKitGTK 2.52.6 are at the current
configured Ubuntu repository versions; no system libraries were changed.

Added diagnose:native and a Linux GDB launcher that reuses Vite and captures native
fatal signals/__stack_chk_fail, thread stacks and loaded libraries without frame
arguments/locals, environment or full-memory dumps. Local reports are private and
never uploaded. Sacrificial fixtures test stack-canary/abort capture, normal exit
and private argument/log handling. This is diagnostic instrumentation, not a claim
that the native crash has been fixed.

Started the normal app under the diagnostic launcher, PID 3600762 (GDB 3600706,
launcher 3600705), log ~/.local/state/gitcerberus/native-crashes/native-20261108T140920Z-3600705.log.
The user can use that window to reproduce. Do not launch a second app, stop their
Vite server, trigger inference deliberately, change global core settings or disable
stack protection. Check the native log for CERBERUS_NATIVE_CRASH_CAPTURED before
claiming a root cause. The separate temporary WebKit core was extracted sparsely
for analysis and then deleted; original /var/crash report is untouched.


## Correct diagnostic app startup (2026-11-08)

The prior diagnostic launch was NOT a working UI: --binary inadvertently bypassed
frontend readiness checks and no Vite server remained. The user correctly reported
localhost connection refused. A live native PID was insufficient verification.
Fixed the launcher to establish frontend readiness even with an existing binary:
reuse a verified Cerberus server, refuse an occupied unrelated port, or start a
session-owned Vite group and wait for HTTP readiness before launching the app.
Only that owned group is stopped on exit/startup failure. Sacrificial tests now
explicitly opt out of the frontend; tests cover readiness, port collisions, reuse,
owned cleanup and --binary preserving readiness requirements.

Stopped only the broken app/GDB/launcher PIDs from the prior turn. The current
launcher is PID 3610584, GDB 3610743, app 3610805; its owned Vite is node PID 3610697.
Current private crash log:
~/.local/state/gitcerberus/native-crashes/native-20261108T141623Z-3610584.log.
HTTP /, /@vite/client and /src/main.tsx returned 200; inspected a screenshot of the
actual native window and confirmed populated Projects, commit history and the
current conversation pane rather than a connection-error page. The original native
abort is still unresolved; capture remains active. Do not start another app/server
or claim the crash itself was fixed. Preserve this running diagnostic session for
the user; the server is its runtime dependency, not an abandoned test server.


## Captured native crash: D-Bus select overflow and file-event storm (2026-11-08)

The diagnostic session captured the real abort in native-20261108T141623Z-3610584.log:
thread 60 hit __stack_chk_fail, caller _dbus_poll at vendored dbus-sysdeps-unix.c:3210;
its return stack was overwritten. libdbus-sys 0.2.7's vendored build did not define
HAVE_POLL, selecting C select()/FD_SET emulation with fixed FD_SETSIZE buffers.
Opening a D-Bus socket after 2048 descriptors reproduced the exact stack-smashing
abort in a private dbus-run-session subprocess, without Tauri/GTK/account access.

Removed the dbus/vendored feature; Linux uses system libdbus (poll-enabled), also
avoiding mixing exported static D-Bus symbols with GTK's dynamic library. The same
private-bus regression now passes. Cargo.lock drops libdbus-sys's C build dependency.
Linux CI check/package preparation explicitly installs libdbus-1-dev; shared pinned
workflows support the existing check-command/prepare-command inputs. No changes
were made to the shared CI repository or the user's system libraries.

The dump had 535 tokio-rt-worker threads; 490 were blocked in repository_changes
Git reads for repository_change_summary. Every filesystem event launched a new
summary for every matching composite automation. Added per-project fixed-window
coalesced checks with a single follow-up during busy reads. Native summary/count
IPC additionally shares same-path concurrent snapshots and limits active blocking
reads/Git process pipelines to four across all projects. Queued callers wait
asynchronously before spawning workers; permits remain with the real blocking
read if the frontend disappears. Error results are not permanently cached.

Validation: before/after high-FD D-Bus regression (before exit134/stack-smashing,
after passes), serial native suite (223 unit + 4 integration, 5 ignored), frontend
build, 20,000-event coalescing/cleanup/retry regression and complete saved-prompts
WebKit UI assertions passed. Native tests verify 100 overlapping same-project
requests share one read and 50 projects never exceed four active readers. One
initial test synchronization race was fixed by waiting for all callers to acquire
the shared snapshot before releasing the fake read. Earlier pending edits remain.
The previous diagnostic app and its owned Vite have exited; reopen only the newly
rebuilt binary, never the old statically linked executable.

Reopened the fixed debug binary under the diagnostic launcher after validation.
Current app PID 3694493, GDB 3694463, launcher 3694404, owned Vite node 3694418.
Current log ~/.local/state/gitcerberus/native-crashes/native-20261108T144046Z-3694404.log.
Verified the actual window PID and screenshot show populated Projects, commit
history and current conversation; frontend returns HTTP 200, /proc maps show the
system libdbus, and the initial descriptor count was 88. Leave this running
session/server intact for the user. Capture remains enabled to detect recurrence.


## Checkpoint review and validation (2026-11-08)

All pending files since 3030081 were accounted for: shared Codex continuation and
activity hints, artifact-count filtering, native crash diagnostics/startup, the
captured D-Bus crash fix, bounded/coalesced reads, their tests and build/docs/CI
updates. No diagnostic logs, cores, screenshots, credentials, generated output or
other-project edits are included. Fresh locked serial native suite passed: 223
unit + 4 integration, 5 ignored. Production build passed (TypeScript, dropdown and
style checks; existing bundle-size advisory). Chat/activity/display/search/storage,
model capabilities, commit-event/coalescing, diagnostic-launcher privacy/readiness
and release-tooling checks passed. Prior saved-prompts WebKit UI assertions passed
on this implementation; new standalone Rust files pass rustfmt --check. The live
diagnostic app and its owned Vite server remain untouched. No push is performed.


## Release review provenance repair and prevention (2026-11-09)

Mountlet's v0.7.6 Release publish failed at 07:15 Europe/Oslo because the approving
Review handoff omitted reviewRun. Integrate and Publish propagated null. The final
publisher correctly rejected it before publishing; main and tags were unchanged.
User authorized prompt improvements and repair/retry of this exact release.

Updated live configured Review/Integrate/Publish prompts through the active app's
savePrompt API, preserving IDs, trigger sets, enabled settings and custom text.
Backed up SQLite config and old/new prompts under config-backups/release-review-
provenance-20261109-063835 in app data (earlier intermediate backups also retained).
Repo prompt copies carry the same role-specific provenance rules and executable
JSON check. Review must derive its own run ID from its configured outgoing filename
and check CERBERUS_ACTIVITY_RUN_ID when available. Forward stages require nonempty
incoming reviewRun before side effects; preserve it, exact SHA, documentation paths
and the complete plan. Own integrate/publish IDs never replace Review provenance.
The check stages JSON and atomically publishes only after validating identity,
required fields, documentation, unchanged forwarding contract and release-ready
publication proof. Initial absent targets remain supported via an empty captured
previousTargetSha string. Wrapped legacy releasePlan is normalized without loss.

Verified original manual plan 120c08b5-97fd-4b22-b6f6-53283d62c926, completed Review
53319ebd-cf12-4a49-a180-287f937ebed3 (e3ff340fd2d50b327b045c9153a233af17fde29a),
its emitted integrate payload, subsequent Integrate/Publish evidence, documentation
paths, ancestry and unchanged remote source/target/tags. Repaired ONLY reviewRun
in the retained release-ready input 51a71550-cb9e-4fbf-9e67-ef9f002b33f5. Protected
backup includes original payload, logs, hashes and recovery-audit.json. Existing
publisher's unchanged guard passed before retry; no approval/lease guard weakened.

Retried the original blocked action through refreshBlockedAutomations and
retryBlockedAutomation in the live app, retaining its original handoff ID/context.
Retry d45d5ec9-e725-4ade-95db-30a12ec15bab completed. Main now has exactly one release
commit 8801c8bdc456d0d02f7f94ea2e196c0b9d2a490f after adba38df36380b5a0099f321ccc9be8967910bc3.
Its tree 7a3187a949ce8e210a8bb75ac37f7d46d881d14a equals reviewed e3ff340's tree.
Verified remote v0.7.6 -> release commit, cerberus/source/v0.7.6 -> e3ff340, and wip
remains e3ff340. Original failure log remains, retry context cleared; job is enabled,
completed and errorUnread=false. GitHub release/package workflows started; their
completion is independent of the successful Release publish script. Inspector was
closed afterward; the existing app/diagnostic server remain running.

Validation: actual prompt-embedded checker tests passed (5 cases with invalid/null
identity, changed contract/docs/SHA/plan, wrapped legacy plan, initial target and
publication-proof variants); existing release publisher disposable-remote tests
passed (13), release-tooling tests passed (3). New checker added to CI. Live prompt
persistence read back and compared exactly; retry and remote Git objects independently
verified. No Cerberus source commit or push requested in this turn. Mountlet's
explicitly authorized release publication was performed by its existing automation.

## Missing tracking configuration in automation prompts (2026-11-10)

Latest shared-CI Review 4c38e65a-a96a-49c5-94f6-e874547d6823 reviewed
commit e3fc706471046c056ff186537e0f83ae8de8bba5 on wip but blocked solely on
missing branch.wip.remote/merge. Existing prompt policy required this block.
Updated live Review, Publish, CI fix, Revise and Integrate through savePrompt and
updated their repository prompt copies. Both absent tracking keys now allow a
verified same-name remote ref on the project's bound canonical repository.
Require verified fetch/push destination, unique remote selection, authenticated
exact-ref lookup, source/checkpoint identity, downstream independent revalidation
and full resolution evidence. Partial/conflicting configuration, unknown/absent
remote refs, ambiguous destinations and temporary correction branches do not use
this fallback. Existing review, integration, ancestry/race and non-force guards
remain. No Git tracking configuration changed and no agent rerun/push requested.

Protected before/after backups are in app-data config-backups/upstream-resolution-*
and upstream-resolution-refinement-*. All five live prompt strings were read back
and matched exactly. Removed unconditional missing-upstream block wording in
Review/Publish and clarified verified destination terminology. Release provenance
checks passed (5); publisher checks passed (13); git diff --check passed. These
checks cover existing release guards, not a behavioral test of agent interpretation.
Prior pending release-provenance changes remain uncommitted alongside this work.

## Release preparation output streams (2026-11-10)

The initial Release script succeeded but emit_handoff printed normal preparation
instructions to stderr, making the log look erroneous. Normal handoff context now
uses stdout; fail/on_error redirect their diagnostic context to stderr and retain
nonzero status. Updated the live manual Release script via savePrompt, with exact
read-back verification and protected config-backups/release-output-* backup.
Updated repository release.sh and its embedded release-publish.sh snapshot; the
live publisher's execution behavior was not changed. Added regression assertions
that successful preparation context is on stdout and absent from stderr. All 13
release publisher tests pass, bash syntax and git diff --check pass. Existing run
logs remain unchanged; no release rerun was needed or performed.

## 1100 paginated conversation resume identity (2026-11-11)

1100 agent thread 01a11ae6-2f6a-79d1-9465-cf345e4bf293 correctly belongs to
/home/eh930/project/management/1100. prepare_history_bases incorrectly passed a
history_base.thread_id (a paginated segment storage ID) to validate_rollout as the
logical session ID. VS Code preserves the original conversation ID in metadata
across these segments, causing a misleading repository-mismatch error. Validate
base segments against the current segment's logical conversation ID instead;
validate current metadata too, retaining canonical repository and identity guards.
No history, index, credentials or conversation IDs were modified. Read-only check
of the actual three-segment lineage confirms consistent repository and logical ID.
Regression test covers storage-ID difference and rejects wrong conversation or
repository. Six agent_sessions tests pass; git diff --check passes. Native change
requires rebuild/restart; live diagnostic process was not stopped or replaced.

## Standard window settings and editable automation workspace (2026-11-16)

Live X11 properties show KDE already supplies Cerberus with a normal native window
frame: _NET_WM_WINDOW_TYPE_NORMAL, _NET_FRAME_EXTENTS 0,0,28,0, no GTK client-side
frame extents. The title bar belongs to the WM frame, which client-area-only
capture tools omit. No custom HTML titlebar was present. Explicitly retain native
decorations, resizing and taskbar presence in tauri.conf.json; no KDE rules changed.

Added Automation settings -> Configure workflows: editable JSON proposal, worker
validation, create/update/delete overview and atomic list Apply with optimistic
concurrency guard; active-run replacements are blocked. Existing runtime state,
CI/email monitoring timestamps and account routes are preserved; unchanged jobs
retain pending condition/CI events. Unknown fields, duplicate IDs, invalid types,
condition sets, handoff/branch syntax, manual inputs, runtimes, project/account
references and stale revisions are rejected. Configuration errors do not disable
rules. Apply starts no manual execution; enabled rules resume normal polling,
including eligible pending contexts. Per-project account routing is not exported.

Native async commands use spawn_blocking for an app-data automation-config/
workspace: current.json, editable workflows.json, catalog.json, schema.json,
README.md, handoffs.md and up to 20 previous snapshots under backups/. Writes use
same-directory atomic temporary files. External draft edits are preserved on
refresh. Files are explicit review snapshots, not an automatic execution path or
continuous mirror; active settings remain in existing storage. Credentials and
logs are excluded; user-authored prompts/scripts remain sensitive user data.
The guide explains versions, stable IDs, full-list deletion, scopes, AND/OR,
handoffs/flags, runtime variables and an example for low-capability agents.

Optional in-app Draft with AI uses connected provider profiles, chosen context
project and account-scoped Codex model choices, with quota notice and owned-draft
stop handling. It runs analysis only and validates returned JSON without applying.
Users can instead copy instructions/open the folder for local agents, or paste a
proposal from any external service. No new generic provider endpoint is installed.
Schema/guide are embedded in native binary and exported with the workspace.

Validation: production build passed (dropdown/style checks, TypeScript, Vite;
existing bundle/dynamic-import advisories remain). Pure configuration regression
checks pass; added to CI. WebKit configuration UI passes explicit Apply, disabled
creation, concurrent-edit rejection, real worker validation, dropdown/layout checks
at 100/140/150% zoom; existing full saved-prompts WebKit regression also passes.
Native library suite passed: 228 passed, 5 ignored (233 total); focused workspace
suite 4/4 passed after final embedded-document change. Rustfmt on new Rust module
and git diff --check pass. No paid inference, real workflow replacement, push or
commit performed. Existing native diagnostic app/server are not restarted; native
commands and explicit window flags require rebuild/restart. Earlier uncommitted
release/prompt/session fixes remain present and are not discarded.

## Checkpoint integration (2026-11-21)

The workflow validator returns copies from its worker, so list replacement now
treats a workflow as unchanged by comparing its exported definition. Unchanged
workflows keep pending condition and CI events. Removed workflows also drop
their saved CI deduplication keys, matching single-workflow deletion. The
WebKit workflow-configuration fixture is included in `scripts/check-webkit-ci.sh`
with the other desktop UI checks and sets `--ui-zoom` while zooming, so the
shared dialog height limit applies at 140% and 150%. Automation settings documentation names
Configure workflows alongside retention and the default script runtime.

## Conversation file links (2026-12-04)

Conversation and automation-response Markdown now distinguishes project file
links from web links. Relative file paths resolve against the selected project's
linked folder and open through `code --goto` with optional line and column
locations. Absolute paths, parent traversal and links that resolve outside the
project are rejected before VS Code is launched. Web links retain browser
opening behavior and the existing Markdown sanitization/URL handling.

Documentation was updated in `desktop/docs/agent-operations.md`. A focused native
test verifies that a file inside the project resolves correctly and that
traversal and absolute outside-project paths are rejected.
