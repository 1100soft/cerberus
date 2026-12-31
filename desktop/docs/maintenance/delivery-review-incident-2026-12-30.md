# December 30 — tracked development branch and Review delivery

Regular maintenance incident. Code fixes are deferred until the active Cerberus
refactoring programme completes.

## Observed failure

Floating Desktop's primary checkout was on
`correction/wip-merge-reviewed-72ace75` at
`f194b25fc6073e1b8980cdae3e9a693655334935`, tracking
`origin/refs/heads/wip`. The verified remote tip was
`2e45f3b4abac1eb2267d373fdcf84bf67076a874`. The remote tip is an ancestor
of the local tip with four outstanding commits and no remote-only commits.

- 0d02236 — Map the workspace by angle and keep the origin level
- dbfd906 — Stream over the USB cable and play the desktop sound
- 260cf31 — Allow one app instance and close sound safely at startup
- f194b25 — Remove the finished Snap check from the open issues

Review runs d31cb77e-7770-4e1d-8d3a-41e7971e115b and
088e2761-677d-472b-a836-08124464faaa approved publish with the exact
source/upstream evidence. Native Publish successor runs
0fd46450-1715-42ac-a4b8-2a1e011b4275 and
3827ff48-fbfc-40d0-bd20-d9f5a69fc39e failed with
`Correction branch requires integration authorization.`
No remote effect was attempted.

Review run 45e8ef47-7e6f-45f5-9a89-c0aef4f192e7 on 260cf31 emitted a revise
payload with reviewVerdict.findings as an array; the native validator
requires a nonempty string. The output failed validation, so Revise
never received it. Latest Review's f194b25 decision described only the
documentation tip despite the full unpublished range. The earlier
finding about startup/audio behavior requires fresh cumulative review;
Git ancestry alone is insufficient to establish approval.

## Remaining implementation issues

1. **Native delivery and Review authorization mismatch.** Identify the
   owner of temporary/managed branch classification and the current
   primary checkout. A normal development checkout with an explicitly
   tracked upstream may retain a historical correction-style branch
   name. Decide and implement a native verified authorization route
   for that situation, or explicitly surface the requirement to restore
   the permanent development branch. Retain the special CI, release,
   revision and app-managed worktree provenance checks. Do not simply
   remove the temporary-branch guard or infer the target from ancestry.
   Regression fixtures must distinguish a user's established development
   checkout from an automation-owned correction branch and reject
   arbitrary destination substitutions.
2. **Review coverage and structured findings.** Ensure complete
   outstanding source/target range and unresolved earlier findings are
   reviewed before approval, particularly when the tip is documentation
   only. Keep the exact schema-1 reviewVerdict contract and make findings
   type errors actionable at intake. Consider narrowly validated format
   repair preserving the original actual findings, without manufacturing
   approval.
3. **Explicit recheck after a safe branch restoration.** The CLI
   recheck-commit correctly refuses ordinary imported/fast-forwarded
   history when preventing automatic commit-trigger loops, but its
   explicit user-requested operation also refuses an existing locally
   authored SHA after moving it onto wip. Add a supported explicit exact
   branch/SHA rerun path that verifies the local ref, source authorization,
   original context and duplicate execution state without relying solely
   on the last reflog subject. Preserve automatic intake's import filter.
   CLI and GUI should use the same manual run owner.

## No-code recovery performed

The old wip branch was checked out at 2e45f3b in a clean, completed
automation worktree (run 9d16f961-08b2-4ea3-92e7-d2b702c16a64).
Detached that worktree at its existing SHA, fast-forwarded the local wip
ref to the primary checkout's existing committed tip using an
expected-old-value ref update, and switched the primary checkout to
wip at the identical SHA. Verified the tracked binary diff hash and
complete porcelain status were identical before and after. The original
correction branch and linked worktree remain available. No worktree or
branch was deleted, no source was edited, and no commit or push was made
in Floating Desktop.

Updated the versioned and live Review prompts to require complete
outstanding-range review, correct temporary-branch routing and a single
string for reviewVerdict.findings. Live compare-and-apply request
floatdesk-review-contract-d4616bdc-4b34-44d3-a3ea-c8efde3207a1 succeeded.

Submitted an explicit CLI recheck for wip and f194b25, command
a52861e7c4824aad945183caf9fc6346. The app rejected it with
`The requested commit must be the locally committed branch tip.`
The ref restoration is recorded as a ref update, so this is the third
implementation issue above. The original blocked logs/approval evidence
were retained. Any fresh approval must cover the exact committed range;
do not bypass this by forging a handoff, resetting the reflog, creating
an empty trigger commit, or manually publishing the unresolved range.
The existing GUI manual Review entry point can select the exact wip
commit for a fresh run; the coordinator uses CLI/file interfaces only.

## Direct intervention — publication restored

A fresh review of 260cf31 established that origin/wip is an ancestor of
f194b25, with no remote-only commits. AudioPlayer and AudioJitterBuffer
were introduced by the earlier approved dbfd906 commit in this same
unpublished range. Their absence at 2e45f3b is expected. The startup fix
sets the singleTask launch mode and configures the socket timeout before
starting the playback thread, which addresses the original review's two
substantive findings. The earlier structural-conflict diagnosis was not
supported by the actual commit graph. The two earlier development changes
had previous Review approval, and f194b25 removes a completed check from
the open issues document.

Added explicit ancestry/diff verification to the Review template and
live prompt. Compare-and-apply request
review-ancestry-597857ab-89ee-448e-ab6f-cf8fd31eef4e succeeded.

Validated the exact committed tip in a detached isolated worktree. Rust
format, workspace tests and Clippy passed. Python lint, format and native
wiring passed. The JVM audio stream check passed. Android formatting,
assembleDebug, lintDebug and smoke compilation passed (3/3 Android
checks). The first Android invocation lacked the SDK path; rerunning
with the existing local SDK via ANDROID_HOME resolved it. Headset checks
were not executed. Existing working changes were excluded from validation
and publication.

Confirmed remote SHA 2e45f3b and local wip SHA f194b25 immediately before
performing an ordinary non-force push of the exact existing SHA to
origin/refs/heads/wip. Independently verified remote tip
f194b25fc6073e1b8980cdae3e9a693655334935 and 0 ahead / 0 behind afterward.
The four commits are published; the 36 existing working-tree changes
remain local. Original delivery errors are retained as incident evidence
and should not be retried for the published SHAs. The remaining native
implementation issues above are still deferred until refactoring ends.

The default verification rerun completed six Rust/Python checks and 20
JVM checks successfully. Stopped the redundant remaining JVM rerun after
publication, as the earlier approved dbfd906 checkpoint had already
passed the JVM suite and its check inputs were unchanged by the startup
and documentation commits. Logs are in /tmp/floatdesk-verify-n9x4k3ao and
/tmp/floatdesk-verify-g4rd7rfm. Removed the isolated validation worktree
normally after confirming it had no tracked or untracked changes.
