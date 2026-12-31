# F5 documentation closeout

**Documentation checkpoint for review.** The wider refactoring
programme still has open scope and verification.

## Snapshot and scope

Source base `f9eec47ae8b7151093537b7f69318821def11d33`. The accepted
`accepted-programme-f4b-site-legacy.diff` snapshot has SHA-256
`0e3eadf736ee8a4b52825c048ca60020e748e5c8039956beee83e8a104f061df`.
F5 updates the [capability map](../architecture.md), the
[desktop index](../README.md), the [repository docs index](../../../docs/README.md)
and the [programme index](README.md) against that snapshot. F5 changes
documentation only.

## Repeated navigation sample

Each task starts at [Desktop documentation](../README.md). The after count is
the sum of the inclusive source excerpts shown below, excluding documentation.
F1 used the pre-map documentation and approximate counts. The new sample uses
the updated capability map and ends when the owner and requested boundary are
visible. This measures a guided reading path. Token telemetry was unavailable.

| F1 task | F1 files / source lines | F5 route and excerpts | F5 files / source lines | Smallest existing verification set |
| --- | --- | --- | --- | --- |
| Find where interrupted automation is eligible for retry | 1 / ~17 | Architecture → Automation runtime and recovery → `src/lib/automationRecovery.ts:214–239`. The owner contains the automatic restart gate and saved-session evidence predicate. | 1 / 26 | `node scripts/check-automation-recovery.mjs` and `check-automation-actions.py` under WebKitGTK. |
| Find where GUI and CLI mail writes converge and enforce project scope | 4 / ~110 (convergence at 3 / ~47) | Architecture → Email → `src/lib/feedback.ts:50–52` → `src-tauri/src/feedback_commands.rs:29` → `src-tauri/src/feedback/requests.rs:67–89,214–219,229–232` → `src-tauri/src/feedback/policy.rs:422–444`. The request owner takes both paths through `execute_scoped`. | 4 / 60 (convergence at 3 / 10, using lines 67–72 of the request owner) | Native `cargo test feedback:: -- --test-threads=1` and `check-feedback.py` under WebKitGTK. |
| Find where to change an automation editor field and verify it | 2 / ~15 | Architecture → Automation definitions and editor → `src/components/SavedPromptsPanel.tsx:61–66,89,111–114` → `src/components/AutomationEditDialog.tsx:232,250–252,401`. Both entry points use the same editor. The `Prompt to save` field and save dispatch remain together. | 2 / 16 | `check-saved-prompts.py` under WebKitGTK. Add `node scripts/check-automation-config.mjs` for validation or workflow file changes. |

The mail path shows the largest reduction in lines opened. The code map names the interrupted retry owner, which exposes the full
eligibility rule in one excerpt. Editor navigation still takes two files for this field. See the
[original F1 sample](f1-handoff.md#navigation-baseline) for baseline excerpts.

## Staged ownership and remaining scope

The accepted snapshot contains targeted extractions. The original
[automation](automation.md), [desktop](desktop.md), and [foundation](foundation.md)
briefs still describe broader work.

| Owner | Staged changes | Open scope |
| --- | --- | --- |
| Scheduler and recovery (A1–A3) | Shared CI matching and candidate checks, mail dispatch, run preparation, and interrupted-session, deferred-account, and delivery retry predicates. The scheduler still orders live effects. | Broader intake and pending dispatch ownership, and the remaining durable retry coordination are follow-up slices. See the [A1 composite](a1-composite-handoff.md), [A2 preparation](a2-handoff.md), and [A3 reconciliation](a3-delivery-handoff.md) records. |
| Architect (A4) | Review route selection, scheduled enqueue and dispatch helpers, queue account resolution in `automationAccounts.ts`, and session transition preparation and outcome recording in `agentChats.ts`. | Inherited dispatch race fixes remain separate functional work. Queue and session lifecycle changes require their own checkpoint and replay coverage. The [verdict handoff](a4-verdict-handoff.md) records the earlier route-only slice. |
| Delivery (A5–A6) | `native_delivery/staged_approval.rs` verifies staged approval and exact child evidence. `native_delivery/reconciliation.rs` prepares a merge candidate and its receipt under the delivery lock. | Destination and producer readiness, ref mutation, remaining receipt orchestration, fallback and release continuation still live with the delivery owner. The two extractions cover specific phases of the brief. |
| Mail, issue feedback and IPC (D1–D4) | Mail request/CLI convergence in `feedback/requests.rs`, read policy classification, move sequencing in `feedback/effects.rs`, scoped issue operations, and the issue command family in `commands/issue_feedback.rs`. | Mail fixture extraction and further folder/write ownership work remain open. Issue migration and other bridge families retain their existing owners. Preserve the migration journal and receipts in any later split. |
| Conversation, editor and graph (D5–D6) | Shared reader scroll helpers and output-row state in the editor. | Provider lifecycle and read/write boundaries, other editor sections, and graph worker/cache/interaction ownership remain follow-up work. |
| Projects, providers and shell (D7a–D8) | Shared native branch checkout lookup, Codex app-server transport, and shared root-style observation for overlays. | Broader project operations, provider account lifecycles, and shell/page refresh and style organization remain open. |
| Verification and repository surfaces (F3–F4b) | Branch sync uses the existing WebKit runner. Release tooling shares tagged-object reads and has an [ownership map](../../../docs/ci-and-releases.md). The [site](../../../README.md#static-site) uses one tab fallback path and the [legacy inventory](../../../legacy/README.md) records retained entry points. | F3 still needs repeated saved-prompts startup/teardown runs and shared-runner failure/timeout parity before generalizing migrations. Broader tooling consolidation, including automation-history, and legacy removal remain outside the accepted slices. |

## Verification

The accepted index was exported to a disposable fixture for executable checks.
F5's documentation links were checked in the worktree. From the repository
root, `python3 .github/scripts/check-release-tooling.py` passed (3 tests), as
did CI-pinned `actionlint` 1.7.12 after its archive digest was verified.
`bash -n .github/scripts/draft-release.sh` and `node --check website/script.js`
passed.

- From `desktop/`, `npm ci --no-audit --no-fund` and `npm run build` passed,
  including dropdown/style checks, TypeScript, and the Vite production bundle.
  Vite reported the existing dynamic import and chunk-size warnings.
- All 20 desktop `check-command` scripts in [Desktop CI](../../../.github/workflows/ci.yml)
  passed. The additional `node scripts/check-{automation-recovery,agents,chatgpt-accounts,email-cache,chat-persistence}.mjs`
  checks passed when run individually. `python3 scripts/check-automation-contracts.py`
  and `python3 scripts/check-release-publisher.py` passed (2 and 13 tests).
- The Vite-independent WebKit checks passed using `xvfb-run --auto-servernum
  /usr/bin/python3 scripts/<fixture>.py`. `check-viewport.py` covered four
  window sizes, each at 75%, 100%, 140%, and 150% zoom.
  `check-native-delivery-dispatch.py` recorded 15 mocked native calls and 28
  mocked model calls. Mesa DRI3 warnings under Xvfb were non-fatal.
- From `desktop/src-tauri/`, `cargo test --locked --offline` passed 306 unit
  tests and 4 integration tests. The focused `cargo test --locked --offline
  feedback:: -- --test-threads=1` run passed all 76 selected tests. The first
  full run failed two author assertions
  because the automation injected Git identity variables. Both passed after
  unsetting `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, and
  `GIT_COMMITTER_EMAIL` for the fixture. The normal suite ignored six tests.
  The ignored GTK folder-picker test passed separately with a disposable
  D-Bus session and Xvfb. The five live or system-dependent cases remain
  outside this run.
- Relative link and anchor validation passed across all five edited Markdown
  files, as did `git diff --check`.

The browser checks listed as open below later passed on the merged source. See the
[merge record](a1-a4-review-handoff.md#merge-with-the-completed-programme--2027-01-01).

Tauri was already running Vite for the primary checkout on port 3000. That
server serves a different source tree. The rest of
[`check-webkit-ci.sh`](../../scripts/check-webkit-ci.sh), including the F1
automation-actions, mail and saved-prompts UI checks, still needs a run against
the staged snapshot when an eligible dev server is available. The branch-sync
runner migration and saved-prompts teardown follow-up also remain unverified
here. The hosted OS matrix, package and release jobs, and live provider
workflows were outside this local run.
