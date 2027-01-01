# A1–A4 review and responsiveness fixes · 2026-12-31

Status: verified. Base: the integrated A1–A4 working tree on
`wip` at `f9eec47`. This batch intentionally changes behavior where listed.

## Review result

The extracted condition, CI, mail, run preparation, recovery, Review routing
and Architect dispatch code was compared with the code it replaced. No
extraction regression was found.

## Behavior fixes

- **CI startup recheck.** The standalone CI queue checks its row again after
  `recoverCiStartup`. An edit during the native request no longer writes a
  receipt or dispatches the old input.
- **Architect dispatch.** `architectAutomationDispatch.ts` checks the revision
  and enablement before and after the handoff claim. An edit in between returns
  the claim and blocks the turn. Previously the edited rule ran with the
  original input.
- **Long run logs.** `automationLogs.ts` compared new output with a snapshot
  trimmed to 100,000 characters. Past that size every streamed update stored
  the whole buffer as a new event and evicted the real history. Updates now
  record only their new text.

## UI thread

- A run rebuilds its log only when its own conversation changed. Every chat
  update used to rebuild every active run.
- `recordAutomationResult` publishes the Architect outcome and retry state in
  one update. Each update of a finished chat writes browser storage
  synchronously.
- `sameAutomationDefinition` skips serialization when both references match.
- `check-native-commands.mjs` runs in every build. It rejects synchronous Tauri
  commands outside a four-name list and async commands that never await. It
  cannot detect blocking work placed before an `await`.

## Shared rules

`consumedConditionRows` in `architectQueue.ts` now selects the cleared rows for
both dispatch paths. `runtimeDefinitionError` in `automationDefinition.ts`
replaces three copies of the definition gate.

## Verification

- `npm run build`
- Node checks listed in `ci.yml` that cover these modules, plus
  `check-automation-recovery.mjs` and the new `check-architect-dispatch.mjs`.
  Both now run in CI.
- All fixtures in `check-webkit-ci.sh` and `check-architect-ui.py`, served from
  a staged copy through the running development server.
- The new CI startup, dispatch and log tests fail on the previous source.

`check-ci-automation.py` left disabled CI rules in place. They count as trigger
competitors, so its standalone queue cases ran through the composite queue. The
fixture now removes them first.

`check-architect-ui.py` imported `agentChats.ts` without the version query that
Vite adds after an edit. It then seeded a second module instance and timed out
on a development server with recent edits. It now reads the application's own
module URLs. One of its runs also timed out in a keyboard step while other
fixtures ran in parallel. That step passed when repeated.

When staging sources under `dist/`, set `CERBERUS_FIXTURE_URL` to the staged
`index.html`. The harness strips a trailing slash, and a directory URL then
serves the live application instead.

Rust sources did not change in this batch.

## Merge with the completed programme · 2027-01-01

The remaining 17 batches (two A4 follow-ups, then A5 to F5) were developed from
an earlier snapshot in an automation worktree. The [F5 closeout](f5-handoff.md)
lists their scope and open work. Their diffs were compared with the code they
replaced. No regression was found.

The three-way merge used the programme's starting snapshot as its base. For
`desktop/src` and `desktop/scripts` it used the checkout before this review.
That checkout lacked the accepted scheduled enqueue slice, and a plain merge
would have reverted it. `enqueueScheduledArchitectTurn` now selects its rows
through `consumedConditionRows`. The fixes above are unchanged.

Checks on the merged source:

- TypeScript, the Vite production build and all 30 `check-*.mjs` scripts.
- The full Cargo suite. The Copilot startup test needs a bundled CLI or
  `COPILOT_CLI_PATH`.
- Automation contract, release provenance, publisher and release tooling checks.
- All 20 fixtures in `check-webkit-ci.sh` and `check-architect-ui.py`. This
  covers the browser checks that F5 left open. `check-feedback.py` timed out
  once under load and passed when repeated.

`check-automation-config-ui.py` clicked a picker a fixed 60 ms after scrolling
it into view. On a busy machine the scroll event arrived later and closed the
menu. The fixture now waits for rendered frames.

The merge is applied to `wip`. The programme's
worktrees, branches, temporary folders and the sibling patches and logs named in
earlier handoffs were retired. They are archived in
`~/.local/share/cerberus-cleanup-2027-01-01`, with restore steps in its README.

The accepted [delivery architecture record](../../../docs/automation-delivery.md)
and a mail fixture wait were also integrated. The Copilot stale-catalog change in
`f8c7cef` was left out. Commits `e3830e3` and `9200fa5` later adopted the
opposite rule and its tests.

## Next step

Choose follow-up work from the open scope in the [F5 closeout](f5-handoff.md).
