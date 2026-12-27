# Batch 4 implementation and validation

Implementation branch: `automation/batch-4-contracts`, based on `wip`
`ddbc5e63839d23d0f9387d1317d8b3dd5c426626`. Implementation commit:
`257c5c3eec68be38bc5745b8e33387fa531ab240`. Live workflow definitions were
not changed.

## Changes

- The runtime now places the schema-1 Review verdict contract before the task
  and diff, with the current Review run ID and exact full reviewed SHA. It
  specifies approved, local-only, revise and blocked output shapes. This targets
  the observed approved handoffs that omitted `reviewVerdict` despite having the
  rubric in their prompt.
- Saved Review handoffs keep the existing native destination and provenance
  checks. The conservative legacy path remains: absent or incomplete verdicts
  cannot use the selective architecture bypass.
- Review logs now record `reviewVerdictStatus` as `complete`, `incomplete` or
  `missing`, separately from `reviewVerdict.architecture`. The log UI and
  history CLI expose the status, decision, exact Review receipt and emitted
  handoff IDs. Old logs without the new optional field stay unobserved rather
  than being counted as current missing output.
- Review, Publish, Integrate, Revise, Architect and CI-fix templates remove
  repeated destination fallback text and tighten routine reporting. The
  authorization, correction, release, recovery and delivery rules remain in
  their owning prompts. Correct failed automation now distinguishes action
  defects from account, credential, permission, app and service configuration.
- Updated the versioned prompt and rollout notes. No workflow schema or native
  delivery authorization contract changed; coordinator-owned live migration
  remains outstanding.

## Prompt and usage measurements

UTF-8 template bytes for the six compacted role prompts changed as follows:

| Prompt | Before | After | Change |
| --- | ---: | ---: | ---: |
| Review | 24,615 | 20,449 | -4,166 |
| Publish | 20,248 | 18,980 | -1,268 |
| Integrate | 15,829 | 14,451 | -1,378 |
| Revise | 8,594 | 7,168 | -1,426 |
| Architect | 2,392 | 1,563 | -829 |
| CI-fix | 7,989 | 6,565 | -1,424 |
| Total | 79,667 | 69,176 | -10,491 (-13.2%) |

The dynamic verdict contract adds run- and SHA-specific bytes to each enabled
Review request and is placed before potentially large diff context. No provider
calls were made for this implementation, so actual request/response bytes,
provider token usage, latency, live invocation savings and verdict omission rate
after rollout are not available. The native-delivery fixture exercised 13
mocked deliveries and 25 mocked model calls; those are regression fixture counts,
not production measurements.

## Validation

- `npm run build` passed, including TypeScript and style checks.
- `check-automation-config.mjs`, `check-automation-inputs.mjs`,
  `check-automation-maintenance.mjs`, `check-automation-recovery.mjs`,
  `check-run-relationships.mjs` and `check-ci-access-notice.mjs` passed.
- `check-automation-contracts.py` (2 tests), `check-release-provenance.py`
  (5 tests), `check-release-publisher.py` (13 tests),
  `check-native-delivery-dispatch.py`, `check-handoffs.py` and
  `check-automation-actions.py` passed.
- `check-saved-prompts.py` passed on the final rerun. An earlier pass exited 0
  after reporting success but printed a WebKit heap-corruption teardown
  diagnostic; the final rerun did not reproduce it.
- Release script syntax checks with `bash -n` passed.
- `cargo check` passed. The full Rust test suite passed when run serially:
  294 library tests passed, 6 ignored, and all 4 integration tests passed. The
  initial parallel run had one queue-lock collision in the unrelated Architect
  persistence test; that test passed in isolation and in the serial suite.
- `git diff --check` passed. Whole-repository `cargo fmt --check` reports
  existing formatting differences in untouched code; no unrelated formatting
  sweep was applied.

## Remaining rollout work

The coordinator should migrate the live Review template through the revision-
aware definition interface, preserve user edits and enabled state, and then
measure completeness and architecture decisions separately from retained live
logs. Native parsing continues to reject malformed present verdicts and
conservatively route missing legacy verdicts. The observed omission should be
rechecked after migration before further prompt reduction.

## Coordinator follow-up

Record completeness for blocked responses and for actual revise emissions.
The latter uses the existing native checkpoint validator to return the
verified outgoing verdict before publication; the publish boundary still
validates the original payload. A malformed or conflicting verdict cannot
authorize a handoff. Ordinary publication guidance retains the distinction
between reviewedSha/upstreamSha and correction-only originalCheckpoint.
Coordinator verification passed the production build, configuration and
reporting fixtures, all ten native handoff tests, recovery and release
provenance checks, and expanded delivery dispatch (13 native deliveries,
27 mock model calls including revision and blocked reporting).
