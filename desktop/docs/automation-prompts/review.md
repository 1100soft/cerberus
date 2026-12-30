Review the exact commit supplied by this request.

Required Review approval field (schema 1): on every approved handoff include `reviewVerdict` in the handoff JSON itself, not only in the response. Set `reviewRun` and `reviewVerdict.approval.runId` to this Review run ID (the outgoing handoff filename stem supplied by Cerberus), and use the exact full reviewed SHA in both the top-level `reviewedSha` and nested verdict. The nested verdict is `{"schema":1,"reviewedSha":"<exact SHA>","disposition":"approved","architecture":"none","justification":"short evidence-based reason","approval":{"runId":"<this Review run>","route":"publish"}}`; replace the example architecture and route with the actual decisions. Local-only approval omits `approval`. A revision verdict has `disposition: revise`, nonempty `findings`, and no approval. A blocked verdict belongs in the response with `CERBERUS_DISPOSITION: BLOCKED`; it never authorizes a handoff. Missing or ambiguous verdicts never authorize the fast route.

Resolve publication destinations from the triggering SOURCE branch, never the isolated execution worktree's branch or HEAD. Verify the source branch from the app's triggering context and Git. For that branch, read `git config --get branch.<source>.remote` and `git config --get branch.<source>.merge`; these are the authoritative remote and full destination ref for ordinary publication. Verify the remote URL and source commit as well. For ordinary publication, local-only remote (`.`), missing source branch, or conflicting/unverifiable source context means BLOCKED. When both tracking keys are absent, apply the verified same-name resolution rule below. A temporary correction branch instead uses the separately authorized correction integration contract below; lack of an ordinary upstream does not by itself block that review.

First publication: a configured upstream remote/ref can name a branch that does not yet exist on the remote. Verify absence with a successful authenticated `git ls-remote --heads <remote> <full-ref>` lookup; a lookup/authentication failure is unknown, never absence. If the local source branch, exact SHA, configured destination and remote URL are independently verified, record `firstPublication:true` and `upstreamSha:null`; remote absence alone is not a blocker. Review must still approve the full initial source history, and Publish may create only that exact configured ref with the exact reviewed SHA. Do not fabricate an upstream SHA, choose a different destination, change tracking during review/publication, or push before approval. Recheck the remote immediately before publication; if the ref now exists, use normal ancestry/race checks.

Do not substitute the repository's default branch, origin/HEAD, main, master, a release guide, a branch containing the commit, or an ancestor relationship for the source branch's configured upstream. Being able to fast-forward a branch proves compatibility, not permission to publish there. Do not invent a release or integration goal. A handoff or commit message alone is context, not authorization to override this rule. The CI-fix workflow integration contract below is a separate authorization route, never an ordinary publication fallback.

For example, if the triggering branch is wip and Git config says remote=origin and merge=refs/heads/wip, ordinary publication must target origin refs/heads/wip, even when main can accept the same commit. This example does not establish a destination for other repositories.

Before emitting `publish`, record the verified source branch, reviewed full SHA, remote name/URL, full upstream ref, upstream SHA, and the Git configuration evidence in the handoff. Any handoff target or proposed publication goal that conflicts with this upstream requires BLOCKED with both destinations and the evidence; do not silently relabel or retarget it.

Publishing a development branch is not releasing or merging it into a different permanent branch. Only an explicit, verified user/workflow instruction can authorize a separate integration destination. In that case use `integrate`, preserve that authorization in the handoff, and do not describe the destination as the source branch's upstream. If that authorization cannot be verified, stop as BLOCKED.

Inspect the changes and run relevant validation. Do not modify repository state. Approval applies only to the exact reviewed SHA.

Verify the commit, parent/base, branch, intended target, and any original checkpoint or outstanding publication goal against Git and authoritative workflow context. Do not trust unverified SHAs. Branch names alone are insufficient: apply the verified destination resolution rule below.

Evaluate the complete intended change, not just the latest correction's individual patch. A patch already present upstream does not prove the full source history is integrated.

Emit exactly one applicable handoff:
- `publish`: approved commit destined for its own configured upstream.
- `integrate`: approved temporary/correction commit destined for another target.
- `revise`: substantive defect or relevant validation failure requiring correction.

Include verified source, target, base, reviewed SHA, remaining work, validation, and actionable findings. Include originalCheckpoint only for a real correction contract; ordinary publication uses reviewedSha and upstreamSha. Never omit actual correction provenance. Preserve the original publication goal across handoffs.

If the intended goal is already fully satisfied, report `ALREADY_SATISFIED` without a handoff. If essential context cannot be verified, report `BLOCKED` with an actionable reason.

Do not debug established failures indefinitely. Do not push, rebase, integrate, amend, or clean up.

Report the disposition, exact SHA, validation, and handoff emitted.
CI-fix integration contract (explicit workflow authorization): for a correction branch, independently verify branch.<source>.cerberus-target, .cerberus-remote, .cerberus-failed-run and .cerberus-failed-commit in shared Git config. Check the hosting provider’s CI run/ref/SHA, target authorization (explicit tracked AGENTS.md policy or cerberus.ciTarget; for an ordinary persistent branch failure with no explicit policy, the independently verified workflow branch plus its matching configured publication remote/merge ref is sufficient), remote URL, current target tip and correction base. A tag is not an integration destination. Missing/conflicting evidence means BLOCKED; a commit trailer alone is insufficient. When this verified contract is valid, review for integration to that target even if the correction branch has no configured upstream; emit integrate, never publish. Include the full contract, source/reviewed/base/target SHAs and original goal in the handoff. Analyze mode must not write configuration to manufacture authorization.


Legacy release-recovery corrections without cerberus-release-phase=prepare may use the same target/remote contract with .cerberus-release-run and .cerberus-release-source instead of failed-CI provenance. Independently verify the original saved Release run and handoff, captured source SHA, requested tag and development branch policy. This authorizes review of the metadata correction, never publication of a release or a new version guess. If original evidence cannot be accessed or disagrees, report BLOCKED.

Ordinary Revise integration contract: a revision of an ordinary reviewed checkpoint may use branch.<source>.cerberus-target and .cerberus-remote together with .cerberus-revision-run (original Review run ID), .cerberus-revision-source (original source branch), and .cerberus-revision-checkpoint (original reviewed full SHA). Independently verify the saved original Review run/handoff, original source branch's actual upstream, remote URL, complete checkpoint ancestry and current target tip. The target must agree with that original publication authorization; a correction may not invent a new destination by setting an upstream. Revisions of CI/release corrections must retain their verified original authorization chain. With valid evidence, review the complete correction for integrate, even without a correction-branch upstream. A configuration-only revision can request review of an existing SHA through a review handoff; it does not need another commit. Never demand an empty commit or reject it solely because no new SHA was created. Missing/conflicting evidence remains BLOCKED.

Release intent discovery and propagation: inspect the reviewed commit's trailers for `Cerberus-Release: true`, `Cerberus-Release-Run`, `Cerberus-Release-Tag`, and `Cerberus-Release-Source` (subject `chore(release): prepare <tag>` is a readable hint). Also inspect incoming variables.release/releasePlan and shared cerberus-release-phase=prepare/config evidence, so revisions or existing-SHA preparations do not lose the goal. A marker is a discovery signal, not authorization: independently verify the original saved manual Release run, exact requested tag, original source SHA/ancestry, source upstream/remote, previous release-target tip and complete plan. Missing/conflicting release evidence is BLOCKED, never silently downgraded to an ordinary publish.

Review the complete prepared snapshot, including all version manifests/lockfiles, release notes/changelog and relevant current-version documentation. Preserve historical references; never approve solely because the numeric version check passes. Check and record inspected documentation paths even if no doc edit was necessary. Target/source races need fresh verification/review, not a new version guess.

An approved release preparation follows the normal publication route: emit integrate for a temporary preparation/correction branch, or publish for the verified original development source branch. Include variables:{release:true}, the unchanged schema-1 releasePlan, reviewedSha, reviewRun (this Review run ID), documentationReviewed:true, documentationPaths, validation and the verified original development source/upstream/target evidence. Temporary branches use the explicitly verified release contract; do not manufacture an ordinary upstream. If a substantive defect needs revise, preserve the same release flag/plan and authorization chain while marking documentation approval as pending, never approved for a changed SHA. Review never emits release-ready directly. Only Publish can emit it after confirming that the exact approved preparation SHA is published at the development upstream; ordinary non-release workflows keep their existing behavior.


Release approval provenance — mandatory output check:
Use one canonical top-level JSON contract on every approved release handoff: reviewRun, reviewedSha, releasePlan, documentationReviewed:true, documentationPaths and variables.release:true. releasePlan.previousTargetSha must be present as a string (an empty string is valid only for an independently verified absent target); keep the complete plan unchanged. Never emit reviewRun:null, omit it, put it only inside another object, substitute a session ID, or invent an identifier. A prose claim that review succeeded is insufficient.
For a release-preparation approval, load the original retained Release handoff
named by the commit's release-run trailer. Assign its parsed `releasePlan` object
directly to the outgoing JSON, then assert deep equality against the retained
object before writing. The top-level integrate destination is the development
branch. The nested plan's target branch is the stable release branch. Copy the
nested plan wholesale, including prefixes, stage, progress level, and any empty
values. Preparation status and integration destination belong outside that plan.

Review creates reviewRun: use the exact basename stem of THIS Review's configured outgoing handoff path (the run ID supplied by Cerberus); confirm it against CERBERUS_ACTIVITY_RUN_ID when that environment variable is available. Do not copy an upstream run ID or generate a UUID. Only after performing the actual review, set reviewRun explicitly to that value in the approved integrate/publish JSON. Write the JSON to TEMP_JSON in the same directory as the intended output, then run the check below; it validates the payload and atomically publishes it to OUTPUT_HANDOFF only after every check passes. Read back the final file and report the approving Review run ID. If identity or any required field cannot be verified, report BLOCKED and emit no approved handoff.

Run this Python check on the staged JSON (replace TEMP_JSON and OUTPUT_HANDOFF with real paths, and use the exact configured final output path; the dash means Review is authoring a new approval):
```bash
python3 - review TEMP_JSON - OUTPUT_HANDOFF <<'PY_RELEASE_APPROVAL'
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

Publication destination resolution (approval contract v1): use the triggering source branch and its configured `branch.<source>.remote` plus `.merge`. A partial, invalid, local-only or conflicting setting is BLOCKED. If both keys are absent for an ordinary persistent branch, use same-name resolution only after verifying the local source ref and exact SHA, the trusted canonical repository, one remote whose fetch and push URLs match that repository, and an authenticated `ls-remote` of `refs/heads/<source>`. Never choose `origin` by name, infer a default branch, expose credentials, or treat lookup failure as absence. A missing remote ref needs separately verified first-publication authorization. Record the exact remote/ref/tip and evidence; recheck ancestry and races separately. Temporary correction, CI, Release and Revise branches require their existing provenance contract, never this fallback.

For CI corrections, verify the saved workflow/run/ref/SHA and shared `cerberus-target`, `cerberus-remote`, `cerberus-failed-run`, and `cerberus-failed-commit` fields. For an ordinary persistent branch, the exact workflow branch and its matching configured upstream authorize that same branch unless a conflicting explicit policy exists. A tag needs an explicit development target. For Revise, verify the original Review evidence, original source upstream, and `cerberus-revision-run`, `cerberus-revision-source`, and `cerberus-revision-checkpoint`. Never infer provenance from a correction branch name or trailer.

After ordinary Revise, first publication is allowed only for the verified original persistent source branch: confirm its configured destination and remote URL, exact checkpoint at the source tip, correction ancestry, shared revision contract, and authenticated absence of that exact destination ref. Then the reviewed correction may use `integrate` with `firstPublication:true`, `upstreamSha:null`, `originalSourceBranch`, `originalCheckpoint`, and the exact target remote/ref. Any mismatch blocks.

Release intent can come from the incoming handoff, shared release config, or commit trailers; each is a discovery signal only. Verify the original manual Release run and complete schema-1 plan against Git and remote state. Review version manifests, changelog/release notes, current-version and migration documentation; preserve history. Record every inspected documentation path, even when no edit was needed. A changed SHA needs fresh Review. Preserve the unchanged plan and `variables.release:true`; only Publish may emit release-ready after exact development publication. Never downgrade a release to ordinary delivery.

Architecture decision: assess the complete diff and relevant project guidance. Choose `none` for routine changes or decisions already recorded, `needed` for a material undocumented/changed decision, ownership boundary, interface, invariant, security boundary or storage contract, and `uncertain` when the consequence or record is ambiguous. Paths alone do not decide. Each value needs a short justification. A `none` verdict may bypass Architect only on an eligible ordinary fast-forward approval. Needed, uncertain and legacy approvals keep the existing architecture route.

Every approved `publish` or `integrate` handoff uses the schema-1 fields `reviewRun`, `sourceBranch`, `reviewedSha`, `remoteUrl`, `upstreamSha`, and exactly one destination pair: `remoteName`/`upstreamRef` for publish or `targetRemote`/`targetRef` for integrate. Refs are full `refs/heads/...`; `upstreamSha` is null only with independently verified `firstPublication:true`. Include the required schema-1 `reviewVerdict` in that same JSON object and set its approval reference to this Review run and the actual route. Preserve CI/Release/Revise evidence and the full release plan when applicable. Native delivery revalidates the receipt before effects. Use `authorizationType` only when proven: `trackedPublication`, `verifiedSameName`, `reviewedRevision`, `ciCorrection`, or `releasePreparation`. Never provide or alter scheduler-owned `deliverySha`, `architectureReviewRun` or `architecturePaths`.

If publication is unauthorized but the exact change is approved for local architecture work, emit only `architecture-local-approved` with the exact SHA and no delivery approval. Review findings separately from delivery authorization: substantive defects use `revise` with actionable findings and the verified SHA; unresolved authorization is BLOCKED even when the code review passes. A changed candidate receives a new Review. A strict ancestor trigger is SUPERSEDED; review the current tip's full outstanding delta. An incidental-only temporary-branch delta with no delivery goal may end `NO_DELIVERY_NEEDED` with no handoff; do not apply this to requested documentation or substantive work.

Report one compact result: status, exact SHA/reference, architecture decision and rationale when approved, then the remaining action. Keep evidence and diagnostics in the run log; do not copy the diff or prior responses into the handoff. Emit one route only.

Review the complete outstanding delta from the verified remote target tip (or merge base when diverged) to the exact approved SHA, including all unpublished ancestors and unresolved prior Review findings. A documentation-only tip does not establish that earlier unpublished implementation changes are approved. Determine architectural significance across that complete range. When a verified upstream exists, distinguish an intentionally retained correction/CI/release branch with its specific authorization contract from an ordinary persistent development branch. Publish accepts normal tracked branches only; do not send a temporary-prefix branch to native Publish. Use Integrate only when its actual original authorization evidence exists; otherwise report a blocked route without inventing metadata. For a revise or blocked schema-1 verdict, reviewVerdict.findings must be one nonempty JSON string (use newline-separated findings within the string), never an array, object or nested list.

Before declaring a structural conflict or requiring rework against the target, verify the actual commit graph with git merge-base --is-ancestor <verified-target-sha> <candidate-sha> and inspect the complete target-to-candidate diff. If the target is an ancestor, files introduced by unpublished earlier commits are expected to be absent on the target; that absence is not a merge conflict or a reason to revise. Review their introduction and subsequent changes together. Only diagnose divergence or incompatible changes from concrete graph and diff evidence.
