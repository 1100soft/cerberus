# Batch 2a implementation and validation

Base: `04899e7`, the accepted Batch 1 follow-up. The existing architecture
roles and the schema-4 automation definition format are retained. Review's
schema-1 verdict is additive to the existing approval handoff. The native
delivery resolver retains authority over the destination, ancestry, release
authorization and effect receipts.

## Routing

- An ordinary publish approval with a validated none disposition and observed
  ancestor evidence can go directly to delivery. Needed, uncertain and legacy
  approvals continue to Architect if the staged workflow is configured.
- Integration/correction, first publication, release and local-only decisions
  preserve their previous policy. The graph shows conditional direct publication
  and integration (including release) alongside architecture maintenance.
- A clean staged checkout at the exact implementation SHA forwards the original
  approval with that same delivery SHA. Architecture children retain the
  original staged approval and must have the approved implementation as their
  direct parent. Repair checks the rejected candidate before execution,
  retains the parent and refuses to forward an unchanged rejected child.
- Critical review remains semantic by default. A parent-snapshot policy can
  authorize the narrowly mechanical final-newline-only case for explicit
  plain Markdown paths; Git diff, modes, exact blob comparison and eligible paths
  are checked. Potential link-bearing or substantive changes require the existing
  semantic reviewer, including applicable project documentation checks.

## Rubric evaluation

[Historical fixture corpus](02a-rubric-fixtures.json) records judgments against
the actual historical diffs. This is a manual rubric evaluation, including a
correction, release-sensitive changes, durable decisions, architecture-only
maintenance and documentation already recorded. The cases are selected by
behavior and are not a frequency sample.

The isolated scheduler fixture compares equivalent staged-workflow inputs.
The legacy ordinary approval followed the Review, Architect and semantic
architecture Review sequence (three model calls). The validated ordinary
none verdict completed through Review and native delivery (one model call).
Needed/uncertain retained three calls, no-change maintenance and explicitly
mechanical review took two, and rejected-child repair took five. These are
mocked scheduler model invocation counts, not live inference duration or cost
measurements.

## Rollout measurement

The completed Review log records `reviewVerdict` and
`architectureMaintenanceBypassed` when the bypass is selected. Completed
staged maintenance records `architectureNoChange` when it preserves the parent.
Use these fields in existing log exports to count disposition frequencies,
actual bypasses and no-change rates for comparable workload windows. Sample
bypassed approvals and inspect their exact diffs against project instructions.
Include legacy/missing verdicts as a separate category. Review the sampled misses
and the reasons for needed/uncertain before refining the rubric.

The production workflow templates and active automation settings have not been
migrated by this implementation. The live rollout should append the updated
Review verdict instructions through the revision-aware workflow file interface,
then measure real approvals. No skip quota is prescribed.

## Implementation checks

- `cargo check` passed. The full `cargo test` run passed 286 library tests
  (6 ignored) and 4 integration tests. The final handoff-owner changes
  also passed the focused 10 native handoff tests.
- `npm run build`, `check-automation-config.mjs`,
  `check-run-relationships.mjs` and `check-release-provenance.py` passed.
- `check-handoffs.py`, `check-automation-actions.py`,
  `check-native-delivery-ui.py` and the expanded
  `check-native-delivery-dispatch.py` passed. The saved-prompts WebKit
  check passed on rerun after the known intermittent OR selector failure
  at 140% zoom.
- `git diff --check` passed. `cargo fmt --check` reported repository-wide
  pre-existing formatting differences, including untouched agent modules.
  No unrelated formatting sweep was applied.
- All eight historical fixture commit references resolve locally.

## Coordinator acceptance and live activation

Grok's review accepted selective routing and identified a potential legacy
staging equality mismatch. The coordinator normalized only absent versus
false skipMaintenance on retry, preserving exact underlying approval
evidence; the native staging test now simulates an interrupted pre-Batch-2a
producer and passed. The ordinary Review prompt also clarifies that
originalCheckpoint is correction-only metadata, so an ordinary approval
is not accidentally disqualified by redundant checkpoint fields.

No pending/claimed delivery or staged architecture handoffs were found in
the configured project repositories during rollout. Batch 1 had not yet
executed live native delivery: the observed Cerberus Review was for the
already integrated local implementation branch, with no authorized remote
destination, and a separate local-only approval stopped at the architecture
path. No artificial publication authorization was supplied.

The live revision-aware workflow request
batch2a-selective-architecture-a31df788-1b70-45dd-ace1-2f9115ae299f
was acknowledged successfully. Review, Architect and Architect review retain
their customized prompts, accounts, scopes and enabled states, augmented by
the new verdict and maintenance guidance. Native Publish and Integrate remain
active. No native merge policy or per-project routine documentation policy
was added. The historical rubric examples remain manually labeled and should
be supplemented by observation of actual Review verdicts.

Coordinator independently reran configuration, run relationships, expanded
delivery dispatch, and the exact legacy staging regression tests, all passed.
The saved-prompts Copilot assertion change was made during Batch 1's
integration and is included as that validation correction, not a new account
routing change. The mechanical review skip is deliberately limited to the
explicit parent policy and final-newline-only modifications.
