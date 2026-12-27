# Release and correction workflow templates

These are reference templates for configured automations, not built-in defaults or
an automatic migration of other users' prompts. The corresponding local Release,
release-recovery, CI fix, Revise and Review automations were updated on 2026-11-04,
and Release publish was added. Existing enabled settings were preserved.

When `architectureReview` is enabled, Cerberus adds the schema-1 Review verdict
contract to each new Review prompt before the task and diff. This keeps the exact
run/SHA/route fields with the approval handoff. Logs distinguish complete,
incomplete and missing verdicts from the architecture decision itself; old logs
without a completeness value are unobserved legacy records. Review approvals
without a verdict keep the existing conservative architecture route.

## Release chain, including documentation

Configure these stages together:

1. **Release** (`release.sh`, manual Bash script): input **progress level** with
   `major`, `minor`, `patch`; optional emitted handoff **(release)**. It captures
   the exact requested version/source/target as a schema-1 `releasePlan` and
   delegates to the agent. It never publishes directly, even if numeric versions
   already match. The original automation run ID is retained.
2. **Release preparation/recovery** (`release-recovery.md`, agent on `release`):
   updates version manifests/lockfiles and relevant current-version docs,
   changelog/release notes and migration notes in an isolated preparation branch.
   It verifies rather than rewrites intentional historical references. All
   substantive edits are committed together and trigger Review. If the existing
   SHA already satisfies preparation, optional **(review)** explicitly requests
   approval without manufacturing a commit. No direct publication/retry bypass.
3. **Review** (`review.md`): detects `Cerberus-Release: true` commit trailers,
   then independently verifies the original manual request, complete plan,
   preparation changes and release documentation. The subject is
   `chore(release): prepare <tag>`; trailers also carry request run, tag and
   original source SHA. Markers identify intent; they never authorize a release
   alone. Review emits normal **integrate** (temporary preparation branch) or
   **publish** (original development source), carrying `variables.release=true`,
   the plan, exact reviewed SHA, review run and documentation approval.
4. **Integrate**, when needed (`integrate.md`): integrates the exact approved
   preparation into its verified development target, preserving the release
   context. After successful or already-completed exact integration it explicitly
   emits **publish**, even when no new commit is needed. Reconciliation that
   creates a different SHA stops for fresh Review and keeps the release markers.
5. **Publish** (`publish.md`): publishes or independently verifies the exact
   reviewed prepared SHA at the original development upstream. Only then it
   emits optional **(release-ready)** with flags **release** and **releaseReady**,
   original plan, review/documentation approval, `sourcePublished:true`,
   `publishedSha`, and `publishRun`. An already-published development commit still
   needs this continuation when the release remains pending. Ordinary non-release
   publications do not emit it.
6. **Release publish** (`release-publish.sh`, Bash script on `release-ready`,
   required flags **release** and **releaseReady**): requires both documentation
   approval and Publish's exact development-publication confirmation. It rechecks
   the remote source tip against the approved SHA, appends one release-target
   commit and creates tags. It never publishes development changes itself. It
   executes an embedded copy of the maintained publisher; update that body with
   `release.sh` (the fixture checks for drift). This step consumes no agent quota.

Revise preserves the release flag, original plan and commit trailers through
corrections. Any changed SHA requires fresh Review; it cannot inherit approval
for earlier code/docs. Neither Review nor Integrate emits release-ready directly.

The default source/target/remote are `wip`, `main`, and `origin`. Override them
with `CERBERUS_RELEASE_SOURCE_BRANCH`, `CERBERUS_RELEASE_TARGET_BRANCH`, and
`CERBERUS_RELEASE_REMOTE` in the manual request. The plan preserves these values,
original source/previous-target SHAs, exact tag, progress level and original run.
Publication rechecks all of them; it never derives a different version on retry.

The agent must update release-specific documentation even when content-related
documentation was already maintained with development commits. Numeric version
validation cannot author release notes. Review may accept already correct docs,
but must inspect and record them. Published historical releases are not rewritten
to repair missing notes without separate authorization.

`release.sh` requires Git, Python 3, and the project version-check runtime (Node.js
or Bash). It discovers a single tracked `scripts/check-version.mjs` or
`scripts/check-release-version.mjs` at any project level. Alternatively, set
`CERBERUS_RELEASE_VERSION_CHECK` to a tracked relative `.mjs`, `.js`, or `.sh`
path. The plan preserves explicit check/tag-prefix overrides. The check must
validate project metadata against `RELEASE_TAG`, exit nonzero on disagreement,
and leave the captured snapshot unchanged.

The approved publisher uses `CERBERUS_RELEASE_APPROVED_SHA`,
`CERBERUS_RELEASE_EXPECTED_SOURCE`, `CERBERUS_RELEASE_EXPECTED_TARGET`,
`CERBERUS_RELEASE_TAG`, `CERBERUS_RELEASE_ORIGINAL_SOURCE` and
`CERBERUS_RELEASE_REQUEST_RUN`; these are populated
from Review's verified handoff by Release publish, not manual input fields.
The prepared commit must preserve the original source ancestry and already be
published to development by Integrate/Publish. The final atomic push appends one
release commit to the previous release-target tip and creates annotated release
and provenance tags; it never moves the development branch. The release tree
equals the reviewed prepared tree. An absent initial target may start with an
orphan release; subsequent history is preserved. A target-tip lease prevents
overwriting concurrent releases. Source changes detected before publication
require fresh verification/review, not an automatic rebase or new tag guess.

Release tags default to `vX.Y.Z`; provenance tags use `cerberus/source/vX.Y.Z`,
outside the `v*.*.*` packaging trigger. Existing tags remain immutable. Failure
handoffs preserve the original request and route through the same preparation
agent. Recovery checks for prior publication before acting and blocks uncertain,
conflicting or already published invalid releases instead of republishing them.

## CI correction and Review

GitHub's `headBranch` field can contain a **tag name**. Both agents must verify
its actual ref type. Cerberus prepares the exact failed commit, fetching a
missing full SHA from configured remotes without moving existing branch/tag refs
or `FETCH_HEAD`; it never substitutes the current checkout. Each remote fetch
has a 60-second timeout and failures retain an actionable error for retry.

The CI fix and Review templates authorize an ordinary persistent branch correction
from the independently verified failed workflow branch and its matching configured
publication remote/merge ref. An applicable explicit tracked `AGENTS.md` policy or
local `cerberus.ciTarget` takes precedence; conflicts block execution. Tag/release
and disposable-branch failures still require explicit target authorization.
Infrastructure and missing-configuration failures do not manufacture correction
branches or commits. Corrections record shared Git config on the branch:

- `branch.<correction>.cerberus-target`: development branch.
- `branch.<correction>.cerberus-remote`: verified remote.
- `branch.<correction>.cerberus-failed-run`: Verified CI run URL.
- `branch.<correction>.cerberus-failed-commit`: failed full SHA.

Release-recovery corrections instead record `cerberus-release-run` and
`cerberus-release-source` so Review can verify the saved original Release run
and incoming handoff. These fields do not configure or impersonate an upstream.
Review independently validates this evidence and emits `integrate`; ordinary
commits still require their actual configured upstream and emit `publish`.
Missing/conflicting authorization is blocked, never guessed from branch names,
a commit trailer, ancestry, the default branch, or the agent worktree's branch.

The 2026-11-04 Mountlet chain exposed a mismatched release version, a provenance
tag triggering packaging, a remote-only commit unavailable to agent startup,
and incompatible correction/Review target rules. These changes prevent those
failure paths; they do not retroactively repair the already published release,
integrate pending corrections, or move its tags.

Validate the publisher with `python3 desktop/scripts/check-release-publisher.py`
from the repository root. Tests publish only to disposable local bare remotes.

## Revision continuation

Use `revise.md` for Revise and configure optional emitted handoff **(review)**.
Substantive tracked-file corrections must be validated and committed; the commit
triggers Review. A configuration-only repair must instead explicitly emit review
for the existing SHA once the blocker is resolved and approval is still needed.
Do not manufacture empty commits or send a duplicate handoff after committing.
Unresolved blockers emit nothing, preventing unchanged Review/Revise loops.

Ordinary revisions preserve the verified original publication target using
`cerberus-target`, `cerberus-remote`, `cerberus-revision-run`,
`cerberus-revision-source`, and `cerberus-revision-checkpoint` on their correction
branch. Review independently verifies the original Review evidence and actual
source upstream. This is integration authorization, not a fabricated upstream;
CI/release revisions preserve their own original authorization chain.

## Native delivery

The schema-4 [example definitions](native-delivery.example.json) replace the
routine Publish and Integrate agent turns with native delivery. They are
disabled examples, intended to be merged into a revision-aware workflow
proposal using the existing catalogue, validation and apply interface. The
fallback and release rows have placeholder IDs and deliberately blocked
prompt/script bodies; replace those rows with the corresponding existing
rules and full templates before applying. Carry
forward the live project scope, enabled state, conditions, priorities and
handoff flags from the rules being replaced. Keep the existing provider
assignment with the agent fallback.

Use the existing Publish and Integrate prompts as fallback agents subscribed to
`delivery-fallback` with required flags `nativePublish` and
`nativeIntegrate`, respectively. The original approval remains at the top
level of the fallback payload. The nested `nativeDelivery` object records the
failed mechanical decision, current target and any retained merge checkout.
If a merge checkout is supplied, inspect it before starting additional
reconciliation. Both native actions can emit `release-ready` directly after
exact development publication and verification of the unchanged release plan.
Keep the existing release publisher subscribed with its release flags.

Enable the merge policy only for projects where a clean native merge is
permitted and ordinary Review watches the correction branch namespace. A
native merge retains one isolated candidate for Review, with its original
revision authorization in shared Git configuration. It never publishes the
new candidate SHA before a fresh approval. A conflict routes to the existing
agent fallback with the checkout and exact parents.

Existing legacy Git and agent definitions remain valid. Drain or explicitly
resolve pending Review, Publish, Integrate and release handoffs before applying
the new routing. The native receipt is keyed to the retained incoming approval
emission, including tied subscribers and retries, and records the resolved
schema-1 delivery input and outcome under the app's delivery-receipts directory.
An interrupted push is reconciled by checking the exact remote ref; completed
outputs are correlated to the original approval emission so they are not
replayed by a retry.


Native outcomes:

- A producer whose completed checkpoint is pending defers dispatch, leaving
  its handoff available; a failed or unverified producer remains blocked
  until its provenance is repaired. No delivery turn or corrector is started
  merely because its handoff appeared before the completed log.
- `fallback` emits the route-filtered delivery-fallback with the original
  approval and nativeDelivery diagnostic. Keep the existing Publish or
  Integrate fallback prompt and inspect any supplied candidate.
- `awaitingReview` retains a clean new merge commit for ordinary commit
  Review. The candidate is unapproved until that Review finishes.
- `delivered`, `alreadyDelivered` and `alreadyReleased` finish the native
  operation. A verified pending release emits release-ready once; its
  payload carries the native receipt identity, and dispatch verifies the
  completed producer and durable receipt. Its consumer must require both
  release and releaseReady.

Migration validation requires a configured release-ready subscriber covering
every project of a release-capable Delivery rule. An enabled Delivery rule requires enabled subscribers with the same scope.
Disabled example definitions can be staged before activation. Keep release-ready optional for
rules that cannot receive release authorization.


When merging the disabled native example into the current workflow document,
retain the existing Publish and Integrate agent definitions and update
their handoff subscriptions as follows. Replace their prompt text with the
updated full publish.md and integrate.md templates after preserving project
customizations. Keep their existing enabled states, priority, provider,
account and other conditions.

```json
{"handoffName":"delivery-fallback","handoffVariables":["nativePublish"]}
```

```json
{"handoffName":"delivery-fallback","handoffVariables":["nativeIntegrate"]}
```

The existing release publisher must retain the release-ready subscription
and require both `release` and `releaseReady`. These are field fragments
for the existing rules, not new standalone workflows. Use the current
revision and project catalogue during validation. An incomplete retained
Delivery execution may be retried from the repaired definition using Run
now and the retained approval selection.
