# A1–A4 review and responsiveness fixes · 2026-12-31

Status: verified, uncommitted. Base: the integrated A1–A4 working tree on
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

Rust sources did not change, and native tests were not run.

## Next step

Continue with A5. The blocked-run scan in `originalConversationRun` searches
message text during rendering and is a candidate for D5.
