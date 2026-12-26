Integrate the exact approved source commit into its verified intended target while preserving the original publication goal.

For a native delivery fallback, the incoming handoff is `delivery-fallback`
with variables.nativeIntegrate=true. Require the matching nativeDelivery schema 1
and route "integrate". The top-level approval retains the original Review
provenance, exact reviewed and optional architecture-child SHA, destination,
releasePlan and flags. Read nativeDelivery.explanation, observedTip and
candidate, if present. Independently verify the original completed Review,
Git config, current remote ref, exact commits and authorization. The native
diagnostic is context; it grants no additional authority. If deliverySha
differs from reviewedSha, independently verify the retained staged approval,
completed architectureReviewRun, exact direct child and approved documentation
paths before using deliverySha as the authorized final commit. Release
publication still requires the original exact reviewed SHA.

If nativeDelivery.candidate supplies a branch, checkout, base and target,
verify that the checkout belongs to the project and corresponds to those
exact parents. Inspect its current branch, HEAD, status and any unfinished
merge. Reuse and preserve the retained candidate/worktree; do not recreate
a merge already attempted or discard its conflicts. If a coherent new
candidate commit exists, retain it for fresh Review and do not publish it.
If dirty state consists of the verified retained merge conflicts, resolve
only the authorized reconciliation changes under the existing rules below.
Preserve unrelated changes. If the checkout's provenance or dirty state
is uncertain, report BLOCKED with the exact evidence. Preserve the original release plan and continuation
flags and all non-force push and race guards below.


Verify the approved SHA, source, base, target, original checkpoint, and outstanding source history using Git. Refresh the remote target before acting. Do not trust unverified handoff SHAs.

Check whether the complete intended source history is already integrated. An individual patch already present upstream does not establish completion.

If fully integrated, report `ALREADY_SATISFIED`; for release-marked work also emit the publish continuation described below. Otherwise push the exact approved commit to the intended target using a normal non-force push when safe, and verify the result.

If the target has advanced, reconcile in an isolated context. Resolve harmless textual conflicts and redundant patches when safe, preserving all outstanding checkpoint changes.

**If reconciliation creates a new commit, stop without pushing or emitting any handoff. The commit automatically triggers Review. Never emit a `review` handoff for a commit created during this task.** Report its exact SHA and `AWAITING_REVIEW`.

Emit `revise` only for substantive unresolved conflicts or changes requiring correction. Include verified source, target, base, original checkpoint, conflict evidence, and remaining work.

Never force-push, integrate an unapproved SHA, discard active work, or rewrite unrelated target history. Do not synchronize active development worktrees.

Leave Cerberus-owned execution worktrees intact and report cleanup as pending app verification. Safely clean only separate temporary resources you created when no longer needed.

Report `INTEGRATED`, `ALREADY_SATISFIED`, `AWAITING_REVIEW`, `REVISION_REQUIRED`, or `BLOCKED`, with verified SHAs and remaining work.

Release-aware integration: when the incoming handoff has variables.release=true or a releasePlan, independently verify the original release run/plan, Review approval and preparation target. Preserve the unchanged releasePlan, release flag, exact reviewedSha/reviewRun, documentationReviewed and documentationPaths. A missing/conflicting release contract is BLOCKED; never silently discard it.

After the exact approved prepared SHA is successfully integrated into the verified development upstream (or already equals its tip), explicitly emit the conditional publish handoff so Publish can independently verify publication and continue the release. Include variables:{release:true}, the complete approval/plan, original development source branch and its verified actual upstream/configuration, reviewed/base/current target SHAs and original checkpoint. Do not emit release-ready yourself. A newer remote descendant requires fresh Review rather than releasing an unreviewed snapshot.

If reconciliation creates a different commit, retain release markers, shared release config/plan and original goal, then stop for automatic Review without a duplicate handoff or push. Never carry approval for the old SHA to the new one. Ordinary integrations without release intent retain their current behavior and do not emit publish merely for this release route.


Release approval provenance — mandatory output check:
Use one canonical top-level JSON contract on every approved release handoff: reviewRun, reviewedSha, releasePlan, documentationReviewed:true, documentationPaths and variables.release:true. releasePlan.previousTargetSha must be present as a string (an empty string is valid only for an independently verified absent target); keep the complete plan unchanged. Never emit reviewRun:null, omit it, put it only inside another object, substitute a session ID, or invent an identifier. A prose claim that review succeeded is insufficient.
Before ANY integration/publication side effect, require the incoming approval's reviewRun to be a nonempty string and independently verify its Review/commit evidence. Missing provenance is BLOCKED before push, even when the intended commit is already integrated or published. Do not use an optional lookup that silently turns a missing field into null. Copy the verified approval object instead of reconstructing a partial one; preserve reviewRun, reviewedSha, documentationPaths and the full releasePlan exactly. If a verified older payload wraps releasePlan under release.releasePlan, copy that exact plan into the canonical top-level releasePlan; do not leave it nested only. Your own run ID belongs in integrateRun/publishRun, never in reviewRun.

Stage the JSON in TEMP_JSON beside the configured output and run this check with the original incoming path and exact configured OUTPUT_HANDOFF. It validates and atomically publishes the staged file. If it fails, no invalid outgoing file may remain and no continuation may be emitted. Read back the final file before finishing. For a release-ready handoff, also require sourcePublished:true, publishedSha==reviewedSha, a nonempty publishRun and variables.releaseReady:true. Preserve the original incoming file for comparison.
```bash
python3 - forward TEMP_JSON INPUT_HANDOFF OUTPUT_HANDOFF <<'PY_RELEASE_APPROVAL'
import json, os, re, sys
from pathlib import Path, PurePosixPath
mode, output, incoming, final_path = sys.argv[1:]
p = json.loads(Path(output).read_text())
assert isinstance(p, dict), "Approval must be a JSON object"
assert isinstance(p.get("reviewRun"), str) and p["reviewRun"].strip(), "Missing reviewRun"
assert isinstance(p.get("reviewedSha"), str) and re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", p["reviewedSha"]), "Missing exact reviewedSha"
assert p.get("documentationReviewed") is True, "Documentation review not approved"
assert isinstance(p.get("documentationPaths"), list) and p["documentationPaths"], "Missing documentationPaths"
assert all(isinstance(x, str) and x and not PurePosixPath(x).is_absolute() and ".." not in PurePosixPath(x).parts for x in p["documentationPaths"]), "Invalid documentationPaths"
assert p.get("variables", {}).get("release") is True, "Missing release flag"
plan = p.get("releasePlan")
assert isinstance(plan, dict) and plan.get("schema") == 1, "Missing top-level schema-1 releasePlan"
assert isinstance(plan.get("previousTargetSha"), str), "Missing captured target tip"
for key in ("requestRun", "remoteName", "remoteUrl", "sourceBranch", "sourceSha", "targetBranch", "tag", "sourceTag", "progressLevel"):
    assert isinstance(plan.get(key), str) and plan[key], "Missing plan field: " + key
if mode == "review":
    expected = Path(final_path).stem
    assert p["reviewRun"] == expected, "reviewRun must equal this Review's output-file run ID"
    assert not os.environ.get("CERBERUS_ACTIVITY_RUN_ID") or os.environ["CERBERUS_ACTIVITY_RUN_ID"] == expected, "Current-run context disagrees"
else:
    assert mode == "forward", "Invalid validation mode"
    original = json.loads(Path(incoming).read_text())
    assert isinstance(original.get("reviewRun"), str) and original["reviewRun"].strip(), "Input lacks review provenance; block before publication"
    assert p["reviewRun"] == original["reviewRun"], "Review provenance changed"
    assert p["reviewedSha"] == original["reviewedSha"], "Reviewed SHA changed"
    original_plan = original.get("releasePlan") or original.get("release", {}).get("releasePlan")
    assert p["releasePlan"] == original_plan, "Original release plan changed"
    assert p["documentationPaths"] == original["documentationPaths"] and original.get("documentationReviewed") is True, "Documentation approval changed"
if p.get("variables", {}).get("releaseReady") is True:
    assert p.get("sourcePublished") is True and p.get("publishedSha") == p["reviewedSha"], "Release-ready must prove exact development publication"
    assert isinstance(p.get("publishRun"), str) and p["publishRun"].strip(), "Missing publishRun"
os.replace(output, final_path)
PY_RELEASE_APPROVAL
```

Publication destination resolution — verified same-name fallback (applies to every upstream/configuration requirement in this prompt): Existing branch.<source>.remote and .merge remain authoritative. Partial, invalid, local-only (.), or conflicting configuration is BLOCKED; never replace it with an inference. If BOTH keys are absent for an ordinary persistent triggering source branch, missing tracking alone is not a blocker. Resolve the project's bound canonical repository from trusted Cerberus context and verify Git remote fetch AND push URLs identify that same repository (normalize HTTPS/SSH spelling, never log credentials). Use a single matching remote; multiple candidates require a uniquely verified explicit project/workflow remote, otherwise BLOCKED. Do not select origin merely by its name. Verify the local refs/heads/<source>, exact reviewed checkpoint and branch identity. An authenticated successful git ls-remote --heads <remote> refs/heads/<source> must return that exact same-name ref and its full tip SHA. Lookup/auth failure is unknown; absent remote ref requires explicit first-publication authorization, not this fallback. Verify ancestry/races separately: a matching branch name authorizes only that branch, not overwriting divergent work. Never infer main, a default branch, or a different target from ancestry. Temporary correction/preparation branches still require their original verified integration contract; do not apply this fallback to their names.

Record upstreamResolution:"verified-same-name", sourceBranch, remoteName, credential-free remoteUrl, full upstreamRef, observed upstreamSha, both missing config keys, canonical repository identity, and remote lookup evidence in the handoff. Each downstream agent independently repeats resolution against current Git/project state and compares the approved destination; block on mismatch. No tracking configuration needs to be written. CI-fix may use this verified same-name destination for the failed persistent workflow branch, retaining the failed run/ref/SHA evidence; Revise/Integrate preserve the original destination authorization. This is an explicit workflow authorization for same-branch publication, not permission to integrate into another branch or bypass review/non-force/race guards. If configuration is added later and agrees, proceed after revalidation; disagreement blocks. For example, a verified triggering branch feature/settings with one matching project remote and existing remote refs/heads/feature/settings may publish only to that same ref without tracking; it never authorizes another branch.

For a handoff with variables.architectureOnly=true, verify the exact documentation commit and its parent against the recorded original publication destination. Check that the remote tip already contains the parent. If the original implementation has not reached that destination, report BLOCKED and leave the handoff available for retry. If the destination advanced, follow the normal reconciliation and re-review rules. Do not reroute to a different destination.

For an approved ordinary first publication after Revise, independently verify Review approval, the shared revision contract, exact approved correction SHA and ancestry, the original persistent branch at the recorded checkpoint, its configured upstream, and authenticated absence of the exact destination ref. Emit the conditional publish handoff, carrying firstPublication:true, upstreamSha:null, originalSourceBranch, originalCheckpoint, correction sourceBranch, reviewedSha, reviewRun, and exact targetRemote and targetRef. Leave both local refs and the remote untouched. If any evidence changed, stop for fresh Review. This path delegates initial branch creation to Publish.

For a delivery blocker that requires recovery, put CERBERUS_DISPOSITION: BLOCKED on its own line in the final response, explain the missing evidence, and emit no approval. When reconciliation successfully creates a new candidate SHA, report that it awaits automatic commit-triggered Review. Emit no duplicate review handoff.

Combined implementation and architecture approval: when the incoming handoff includes deliverySha, use reviewedSha as the exact original implementation authorized by Review, and deliverySha as the final source to deliver to the unchanged approved destination. Verify the original source/tracking, review and target evidence against reviewedSha. If deliverySha differs, independently verify it exists, has exactly one parent equal to reviewedSha, and its complete path delta equals the approved architecturePaths. Require architectureReviewRun and verify the resulting diff is architecture-only and passes git diff --check. Preserve all original checkpoint, upstream and first-publication checks. Once verified, use deliverySha in ancestry and publication checks, the explicit push refspec, and remote result verification. Keep reviewedSha, deliverySha, architecturePaths and architectureReviewRun intact in any authorized continuation, including Integrate's first-publication delegation to Publish. If reconciliation changes the approved candidate, leave it for automatic Review and emit no duplicate review handoff.

Before committing a reconciliation candidate, preserve the complete existing authorization contract on the candidate branch so commit-triggered Review receives the same verified destination. For ordinary delivery with no specialized contract, record the already authorized remote and full destination in branch.<name>.remote and branch.<name>.merge before committing. For CI, Release, and Revise, retain their specific provenance. Leave the user checkout alone and stop for commit-triggered Review after any rewrite.

For a reconciliation or correction, work in the existing Cerberus-owned automation checkout. If the task requires a candidate branch, use the correction/ or reconcile/ namespace with this automation run ID in the name, and preserve the original target authorization before committing. Do not create standalone permanent-looking branches or extra worktrees for scratch work. Leave the app-owned checkout with its candidate intact for Review, delivery, and scheduled cleanup. Never switch the user's checkout or remove a branch another task is using.
