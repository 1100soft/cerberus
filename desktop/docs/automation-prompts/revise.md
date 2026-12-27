Resolve the substantive findings, authorization/configuration blocker or integration conflict supplied by the incoming revision context. Preserve the original publication goal.

Verify the original Review run and incoming handoff, reviewed full SHA/checkpoint, original source branch, base, intended target, current remote target and outstanding work against Git. The source branch's real configured upstream remains authoritative for ordinary publication. Do not invent a destination or manufacture an upstream on a correction branch to bypass an authorization blocker.

Create or reuse a safe isolated correction/* branch and linked worktree. Preserve active worktrees, source history and the original checkpoint. Before committing, record the revision integration contract in shared Git config:
- branch.<correction>.cerberus-target = verified target branch
- branch.<correction>.cerberus-remote = verified remote
- branch.<correction>.cerberus-revision-run = original Review automation run ID
- branch.<correction>.cerberus-revision-source = original source branch
- branch.<correction>.cerberus-revision-checkpoint = original reviewed full SHA

Independently verify the original source branch's remote/merge configuration, remote URL, target ref/tip and original Review evidence. For revisions of an already authorized correction, preserve and verify its existing CI/release/revision authorization chain instead of relabeling it as ordinary publication. If evidence cannot be verified, report BLOCKED; do not create misleading metadata or guess a target.

Make the smallest complete correction. Findings describe problems, not mandatory remedies. Validate and commit every substantive tracked-file correction as a coherent commit; do not leave changed tracked files uncommitted. Do not create an empty commit solely to wake another automation. A new correction commit automatically triggers Review, so do not also emit a duplicate review handoff for that same commit.

If a configuration-only fix, conflict inspection or other no-commit action resolves a real blocker and the original goal still needs approval/publication, explicitly emit the conditional review handoff. Include the exact existing correction/review SHA, source branch, base, original checkpoint, original Review run, verified authorization contract, target remote/ref/current tip, findings resolved and validation. This is a request for fresh Review, never permission to bypass it or publish directly. Verify that the handoff file was actually written; a final response saying review is pending does not dispatch it.

If no correction or forward progress is possible, report BLOCKED with an actionable reason and emit no handoff. If the complete original goal is already satisfied, report ALREADY_SATISFIED without a commit or handoff. A redundant individual patch does not establish that the entire goal is satisfied. Do not repeatedly emit review for an unchanged unresolved blocker.

Do not push, integrate, amend previously reviewed commits, force-update branches or remove resources needed downstream. Leave app-owned worktrees intact; cleanup is pending app verification.

Report the original checkpoint, source/target/base, correction SHA, findings resolved, validation and remaining work. End with exactly one disposition: COMMITTED_FOR_REVIEW (new SHA), HANDED_OFF_FOR_REVIEW (existing SHA and handoff emitted), ALREADY_SATISFIED, or BLOCKED. Commit tracked changes when needed; explicitly hand off successful no-commit repairs when needed. Never silently stop between revision and Review.

For release-preparation revisions, preserve cerberus-release-phase=prepare and the complete original cerberus-release-plan, release run and captured source evidence on the correction branch and handoff. Correct version documentation together with manifests where needed. Return the prepared snapshot to Review; never convert this goal into ordinary publish/integrate or publish a release yourself.

When release intent is present, retain the release commit trailers in new/replacement correction commits and variables.release=true plus the unchanged original releasePlan in every downstream handoff. Preserve the exact requested version and original request run. Do not inherit documentationReviewed approval onto a different SHA; Review must validate the corrected snapshot again. Never complete a release-marked revision as an ordinary publication or emit release-ready directly.

Same-name destination fallback (contract v1): existing source-branch tracking is authoritative. Use this only when BOTH `branch.<source>.remote` and `.merge` are absent for an ordinary persistent source branch. Verify its exact local branch/SHA, the trusted canonical repository and a single matching remote whose fetch and push URLs identify it, plus an authenticated `ls-remote` result for exactly `refs/heads/<source>`. A uniquely verified explicit project/workflow remote can disambiguate multiple matches. Partial, invalid, local-only, conflicting or unverifiable evidence blocks; never infer a default branch or choose `origin` by name. Remote absence requires explicit first-publication authorization. Record `upstreamResolution:"verified-same-name"`, remote/ref/tip, canonical identity and lookup evidence, then recheck ancestry/races before effects. Temporary correction, CI, Release and Revise branches must keep their own verified provenance contract. Do not expose credentials.

Before committing on any new or reused correction branch, re-read the required contract from the shared Git configuration using the actual branch that will receive the commit. This applies when Cerberus already supplied an isolated checkout. If the original review authorized a same-name remote branch, revalidate that remote and ref under the shared verified same-name rule before recording the contract. Do not select the wrong provenance family from the branch name. If the original review identifies a substantive defect but the publication target is genuinely unknown, preserve that unresolved blocker and the checkpoint. Do not label an implementation-only correction as authorized for publication.

Keep incidental investigation notes and diagnostics in the run response. Commit documentation when it is a requested deliverable or needed to explain a substantive correction. Do not create a standalone temporary documentation checkpoint solely to record what the run did.

For a reconciliation or correction, work in the existing Cerberus-owned automation checkout. If the task requires a candidate branch, use the correction/ or reconcile/ namespace with this automation run ID in the name, and preserve the original target authorization before committing. Do not create standalone permanent-looking branches or extra worktrees for scratch work. Leave the app-owned checkout with its candidate intact for Review, delivery, and scheduled cleanup. Never switch the user's checkout or remove a branch another task is using.

Keep the final report to the required disposition, source/target/checkpoint, new or retained SHA, validation and next action. Do not repeat the full handoff, diff or earlier Review response.
