# Batch 1 coordinator review — conditional acceptance

Reviewed 2026-12-26. Implementation e5af51f and handoff 85f446e are on
automation/batch-1-native-delivery in the cerberus-batch1 sibling worktree.
The branch is clean, based on 954ddf6, and its diff passes git diff --check.
Grok's independent review agrees that the native delivery design meets the
intended contract. Keep the branch as an implementation checkpoint. Live
migration and final integration acceptance remain gated on the follow-up below.

## Follow-up assignment for the Batch 1 agent

Use GPT-6.2 Sol Medium. Continue on the existing implementation branch and
worktree. Preserve the existing native contract and the user's live configuration.

1. Require conditional delivery-fallback throughout validation. The existing
   nativeDeliveryDefinitionError validates allowed names but accepts an empty
   output list. Supply the mandatory output when selecting Delivery in the
   editor and validate it through definition import, native workflow config
   and runtime compatibility. Legacy incomplete definitions should fail
   visibly with a repair path; never silently disable or discard them. Include
   invalid import, editor edit, manual run and valid round-trip tests. Validate
   release-ready subscription during migration for release-capable rules.
2. Eliminate the producing-log readiness race. savedPrompts.ts currently wakes
   handoffs before finishAutomationLog, including staged architecture and
   ordinary approval paths; native_delivery.rs waits only 50 × 100 ms.
   Establish a durable completed-producer/approval boundary before eligible
   delivery dispatch. Reuse existing scheduler, log checkpoint and claim
   mechanisms. Handle arrival via background scanning as well as immediate
   wakeups, restart between publication and checkpoint, already retained
   approval, staged architecture child and release continuation. A pending
   producer must defer safely, not fail and consume a corrector invocation.
   Failed or unverified producers must never authorize delivery. Do not merely
   increase the timeout. Add a slow producer and interrupted checkpoint test.
3. Update Publish/Integrate fallback templates and the example migration to
   consume nativeDelivery context (original approval, reason, observed tip,
   retained candidate/checkout when supplied), including nativePublish and
   nativeIntegrate flags. Independently verify their context and avoid
   recreating an existing merge candidate. Preserve verified release plan and
   no-force publication rules. Document which native outcomes defer, fall back,
   need fresh Review or finish. Align Review's versioned input with the native
   contract and staged/legacy adapter; do not change production prompts.
4. Verify the five outstanding integration fixtures on the implementation
   worktree: check-branch-sync.py, check-handoffs.py, check-saved-prompts.py,
   check-automation-actions.py, check-ci-automation.py. Port 3000 remains owned
   by the original app session at coordinator review. Do not terminate it or
   test against its unrelated source. Add explicit configurable fixture
   origin support to the shared WebKit harness if required, with default
   origin unchanged, and coordinate temporary isolated Vite test ownership
   according to desktop/AGENTS.md. If no permitted test server can be used,
   report the exact blocker and leave release gated until the checks can run.
   Add a full ordinary Review → native delivery and staged approval → native
   delivery dispatch fixture with mocked native execution; include fallback,
   retry, legacy and release continuation, no extra agent on success. Correct
   the inverted native delivery UI assertion message.
5. Check repository-common-directory locking for older git actions and
   independent worktrees, including nested lock acquisition and UI waiting.
   Retain receipt durability across restart and rollback. Document a deferred
   receipt retention strategy tied to replay eligibility and completed effects;
   do not prune uncertain or retryable receipts.
6. Rerun relevant native tests, configuration and relationship checks, build,
   WebKit delivery editor checks and diff review. Record results and commit a
   follow-up in the existing branch. The previous handoff records 276 passing
   library tests (6 ignored), 4 passing integration tests, 15 native delivery
   regressions among the library tests, build, config/relationship, release and
   focused UI checks. These are implementation-agent results; the coordinator
   has not rerun them. Retain any unrelated formatting warnings as such.

## Coordinator integration gate

After the follow-up, review the final diff and integrate the implementation
with the current source checkpoint. Validate complete runtime paths before
activating native delivery. Prepare revision-aware staged config changes,
using live definitions at that time (not older localStorage projections).
Keep existing active and pending runs on their original contracts and preserve
the ability to roll back definitions without replaying external effects.

Migration must update Review approval payload, preserve existing architecture
routing until Batch 2a, and install route-filtered agent fallback subscriptions.
Release-ready must have the required original release approval flags and native
receipt provenance. Verify no tied original Publish/Integrate subscriber
continues receiving the ordinary approval while native delivery is enabled.
Test on fixtures before switching live workflows; a user's already pending
delivery must not disappear or execute twice.

Batch 2a may begin read-only design and fixture preparation on the Batch 1
checkpoint now. Land its implementation on the accepted follow-up base.
No changes to live workflows, hosted remotes or running app are authorized
by this review itself.


## Follow-up checkpoint review — 04899e7

The follow-up implementation fbaad83 and updated handoff 04899e7 satisfy the
specific functional follow-up requests: mandatory fallback validation and
repair, completed-producer eligibility in selection/manual/native execution,
receipt-backed continuation, fallback templates and nested common-directory
locking. The branch is clean and its full diff from 954ddf6 passes diff --check.

Coordinator independently reran these checks against the follow-up checkout:
- check-automation-config.mjs — passed;
- check-run-relationships.mjs — passed;
- check-native-delivery-dispatch.py — passed in isolated bundled WebKit,
  including ordinary and staged Review, slow producer, legacy, fallback,
  retry, release-ready, and zero delivery model calls on ordinary success;
- check-native-delivery-ui.py — passed against the isolated production assets,
  including mandatory fallback, repair and 100/140/150% zoom.

Temporary dependency link and static fixture servers were removed. The
implementation agent reports successful native check/test (283 library tests
passed, 6 ignored; 4 integration tests passed; 18 focused delivery tests),
production build, release and additional tests in its updated handoff.
Coordinator has not rerun the Rust suite or production build.

Accept this as the **development base for Batch 2a**. The five legacy Vite
fixtures are still a final integration/activation gate: port 3000 is serving
the existing user Tauri session and a second standalone development server
would violate desktop engineering rules. Do not delay dependent isolated
implementation for this environmental constraint. Run those checks against
the integrated candidate before live activation, preferably alongside the
Batch 2a integration tests when the existing development session is available
for coordinated validation. No production configuration migration yet.

Batch 2a implementation agent: branch from 04899e7, retain native delivery
schema-4 and completed producer evidence, and extend the minimal Review
verdict and selective architecture routing as described in
02a-selective-architecture.md. Do not alter native receipt semantics without
coordinating with Batch 1. Keep current fallback routes for unknown verdicts.

## Live rollout

At the user's request, fast-forwarded wip to 04899e7 on December 26 and
allowed the existing Tauri development session to rebuild. The integrated
source passed the branch-sync, handoffs, automation-actions and CI automation
WebKit fixtures. The saved-prompts fixture initially failed on a stale
disconnected-account expectation (the current resolver correctly requires
a verified connected GitHub identity); the assertion was updated to check
both disconnected rejection and verified assignment. The first rerun stopped at the OR condition selector at 140% zoom; a second
rerun passed the entire saved-prompts fixture. All five previously outstanding
fixtures therefore passed on the integrated source, with an intermittent
selector failure observed. The focused delivery editor and scheduler checks
previously passed independently.

Applied live configuration through the approved, compare-and-apply workflow
file request interface. The initial request rejected a stale export; rebuilt
the patch against the current persisted definition snapshot and received
the successful schema-4 acknowledgement
`batch1-native-delivery-5c44dc31-6a66-4c9c-97cd-8daef5051cd1`.
Preserved the user-customized Review prompt and appended the new approval
contract. Existing Publish and Integrate agent IDs, accounts, settings
and prompts were retained as route-specific fallbacks, with the native
fallback context guidance added. Native Publish and Integrate are enabled
for all current/future projects with the original trigger/branch filters.
Native merge preparation is initially off; divergent delivery routes to the
existing specialist agent. Existing release-ready subscriber and Architect
chain are retained. No force push or deliberate production test commit was
performed. Observe the next real approved delivery and inspect its receipt,
run time, fallback, and release continuation if applicable before expanding
native merge policy. No native live run had occurred at the time of rollout.
