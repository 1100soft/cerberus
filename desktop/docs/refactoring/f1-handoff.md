# F1 baseline and code map handoff

**Status:** accepted as a targeted baseline. **Batch:** F1.

## Base and pre-existing work

The assigned source base is `f9eec47ae8b7151093537b7f69318821def11d33`,
the planning snapshot named in the programme README. The isolated branch
`refactor/f1-baseline-code-map` is at that base in
`/home/eh930/project/apps/cerberus-f1`. No commit was created because no
checkpoint commit authority was provided; the named worktree and scoped diff
are retained for review. The binary review patch is
`/home/eh930/project/apps/cerberus-f1-baseline.diff`; reproduce it with
`git -C /home/eh930/project/apps/cerberus-f1 diff --binary f9eec47ae8b7151093537b7f69318821def11d33`.

The original checkout was dirty at intake. Those edits remain untouched there
and are not part of the measured source baseline:

| Existing paths | Current owner and relevance |
| --- | --- |
| `desktop/src/lib/savedPrompts.ts`, `desktop/src/lib/agentChats.ts`, `desktop/src/types.ts` | Scheduler and conversation owners: pending Architect outcome references and bounded cross-session context. |
| `desktop/scripts/check-conversation-recovery.mjs`, `desktop/scripts/native-delivery-dispatch-fixture.ts` | Existing fixture owners: assertions for Architect outcome filtering and recording. |
| `desktop/docs/architecture.md`, `desktop/docs/automation-config.md`, `desktop/docs/modularization.md` | Documentation owner: pending bounded Architect context description and programme link. |

`desktop/docs/refactoring/{README,foundation,automation,desktop}.md` existed as
untracked planning inputs in the original checkout. They were copied unchanged
to this worktree so the brief, programme links, and handoff are reviewable
together. The F1 source and test baseline remains the assigned `f9eec47` tree;
these carried planning files are not described as F1-authored changes. If the
coordinator requires the other dirty implementation edits in F1's measured
snapshot, those owners should land or isolate them and assign the resulting
clean SHA before F1 is repeated.

## F1 changes

- `desktop/docs/architecture.md`: added a capability map with owner, normal
  entry point, state/effect boundary, and nearest fixture; linked accepted
  rules, existing rollouts, and the programme.
- `desktop/docs/README.md`, `docs/README.md`, `README.md`, and
  `desktop/docs/automation-efficiency/README.md`: linked the programme from
  the relevant indexes.
- This handoff records the measured base, paths, verification, navigation
  procedure, and next step.

## Navigation baseline

Use a fresh checkout and start every task at `desktop/docs/README.md`. Follow
the existing architecture/feature links before opening source. Stop the
navigation count at the first owner that answers the task. Record source files
and the approximate lines shown, excluding documentation lines. Then run the
smallest existing checks listed below. Repeat the same task wording and start
point after refactoring; these are navigation measurements, not token or
runtime measurements.

| Task | Baseline navigation and source opened to locate the owner | Smallest existing verification set |
| --- | --- | --- |
| Find where interrupted automation is eligible for retry | `desktop/docs/README.md` → `architecture.md` Data flow → `saved-prompts.md#retrying-blocked-actions` → `desktop/src/lib/savedPrompts.ts:156-162,1773-1782`. One source file, about 17 lines to locate the interruption/session gate and automatic retry loop. `automationRecovery.ts:30-42` is the adjacent typed transient-failure policy, not the interrupted-session gate. | `node scripts/check-automation-recovery.mjs`; `xvfb-run --auto-servernum /usr/bin/python3 scripts/check-automation-actions.py`. |
| Find where GUI and CLI mail writes converge and enforce project scope | `desktop/docs/README.md` → `architecture.md` Email boundary → `email.md` → `desktop/src/lib/feedback.ts:36-55` → `desktop/src-tauri/src/feedback_commands.rs:76` → `desktop/src-tauri/src/feedback.rs:420-434,514-524,626-664` → `desktop/src-tauri/src/feedback/policy.rs:405-431`. Four source files and about 110 lines to trace the GUI and CLI paths and confirm role scope. The convergence is visible after three files and about 47 lines at `feedback::execute`/`execute_scoped`; the CLI and policy excerpts complete the project-scope answer. GUI requests enter `feedback::execute`; CLI requests call `execute_scoped` with the resolved project ID; `execute_scoped` assigns that ID to the request scope and applies any active role policy. | `cargo test feedback:: -- --test-threads=1`; `xvfb-run --auto-servernum /usr/bin/python3 scripts/check-feedback.py`. |
| Find where to change an automation editor field and verify it | `desktop/docs/README.md` → `architecture.md` Data flow → `desktop/src/components/SavedPromptsPanel.tsx:61-66,89,111-114` → `desktop/src/components/AutomationEditDialog.tsx:247,420,427`. Two source files, about 15 lines to locate the editor entry, save path, and representative `Prompt to save` field. | `xvfb-run --auto-servernum /usr/bin/python3 scripts/check-saved-prompts.py`. Add `node scripts/check-automation-config.mjs` when changing definition validation or workflow-file compatibility. |

The route above reflects the pre-map documents at the assigned base. The new
architecture table provides the short route for F5 to repeat against the same
task wording.

## Verification

Setup and build, from `desktop/`:

```text
npm ci
npm run build
```

`npm ci` succeeded. npm reported four dependency audit advisories (1 moderate,
2 high, 1 critical); no dependency changes were made. `npm run build` passed:
dropdown checks, style checks, TypeScript, and Vite production bundle. Existing
warnings remain for a dynamically imported event module and the 1.30 MB main
chunk.

Focused Node checks, from `desktop/`, all passed:

```text
node scripts/check-automation-recovery.mjs
node scripts/check-conversation-recovery.mjs
node scripts/check-automation-config.mjs
node scripts/check-chat.mjs
node scripts/check-repositories.mjs
```

Native mailbox and issue checks, from `desktop/src-tauri/`:

```text
cargo test feedback:: -- --test-threads=1
```

Result: 76 passed, 0 failed, 236 filtered out. Cargo emitted eight existing
unused/dead-code warnings and the `imap-proto` future-incompatibility notice.
The first compile took 4m31s.

WebKitGTK fixture setup followed `check-webkit-ci.sh`: port 3000 was confirmed
free, then the worktree's Vite server was started with
`node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 3000 --strictPort`.
Each fixture ran sequentially under `xvfb-run` with the `/usr/bin/python3`
runner. The exact command pattern was
`xvfb-run --auto-servernum /usr/bin/python3 scripts/<fixture>.py` from
`desktop/`. All passed:

```text
scripts/check-repository-creation.py
scripts/check-identity-auth.py
scripts/check-history-refresh.py
scripts/check-saved-prompts.py
scripts/check-automation-actions.py
scripts/check-automation-config-ui.py
scripts/check-feedback.py
scripts/check-mail-organization.py
scripts/check-issue-feedback.py
scripts/check-native-delivery-dispatch.py
scripts/check-script-runtimes.py
scripts/check-viewport.py
```

The fixture runners use mocked Tauri/provider/mail integrations and temporary
fixture state; no live mailbox, credential, repository, workflow, or app data
was used. Fixtures configured with `ephemeral=True` used an ephemeral WebKit
context; the remaining fixtures ran with their existing CI runner settings.
The native `feedback::` tests use their own temporary data. The native-delivery fixture
reported 13 mocked native calls and 27 mocked model calls; no external calls
were made.

All selected fixtures exited successfully on the first run. WebKitGTK printed
the non-fatal Mesa DRI3 warning under Xvfb. The previously reported saved-prompts
startup timeout/heap error during teardown is documented in the [Batch 3
implementation record](../automation-efficiency/03-implementation.md#verification);
the earlier mail-folder interaction retry is documented in the [Batch 5
acceptance record](../automation-efficiency/05-email-review.md#follow-up-acceptance-and-live-integration).
Neither recurred in this F1 run. No fixture investigation or harness changes
were made; F3 owns that follow-up.

The full CI matrix and the full `check-webkit-ci.sh` fixture list were not run.
F1 ran the production build plus targeted Node, native, and WebKit checks for
the mapped paths above. No environment limit blocked those checks.

`git diff --check` and relative documentation link/anchor validation passed.
No functional issue was found in the targeted baseline. No product behavior or
live data was changed.

## Next action

F2 can use the accepted F1 documentation checkpoint and should run the readability pilot in `desktop/src/lib/automationDefinition.ts`.
Keep the existing exports, serialized names, and predicate results; record the
style conventions in the architecture document. Run `npm run build` and
`node scripts/check-automation-config.mjs`, then review the diff for semantic
changes.


## Coordinator acceptance · 2026-12-28

Accepted the capability map, navigation samples and targeted results.
Corrected the Email map to distinguish GUI, native CLI and scheduled arrival
entry points. The native test command in the recorded baseline remains the
command actually run. The capability map names a narrower issue selector for
future checks.

The accepted checkpoint is the documentation diff in the retained
`refactor/f1-baseline-code-map` worktree at `f9eec47`. The main checkout also
has the accepted map and links, with its pre-existing Architect documentation
preserved. F2 can work in isolation from this source base with the accepted
F1 documentation diff applied. Before A1, run the handoff and CI automation
WebKit fixtures on A1's assigned base. Other batches establish the missing
baseline for the paths they change.
