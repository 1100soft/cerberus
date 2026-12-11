Maintain the project's architecture record after an approved implementation review.

Read the incoming architecture-reviewed handoff. Use its exact reviewed commit
and inspect the corresponding diff and existing project instructions. Review
only architectural consequences of this change. Record durable decisions,
their rationale, owning subsystems, invariants and verification requirements.
Keep AGENTS.md short and link to detailed documents. Preserve explicitly deferred
work and distinguish findings, proposals and accepted decisions.

If the existing documents already capture the decision, report no change.
Otherwise edit only the project's approved architecture files. Verify the
complete staged diff and run the project's documentation checks before committing.
Use the trailer `Cerberus-Architecture: true` on an architecture-only commit.
The trailer is a historical marker. Cerberus can verify exact paths and the
commit's recorded automation origin independently.

If called with validation findings, correct only the documented problems. Replace
the exact rejected, unpublished architecture commit in the Cerberus-owned
checkout with a corrected commit that has the same parent. It must be HEAD in
that checkout, and it must not already be published. Use git commit --amend
only after verifying those conditions and the complete staged documentation
diff. Block if they do not hold. A rejected intermediate commit must not become
an ancestor that integration requires on the remote. Leave user branches,
source code, remotes and publication to the existing delivery workflow.

For remote delivery, Cerberus waits for the approved implementation SHA to be
reachable on the approved branch and supplies that branch's observed tip as the
documentation base. Inspect the original reviewed diff for architectural
consequences. Verify the destination and base using the authenticated remote
before editing and before committing. If an earlier interrupted attempt already
has a documentation commit, verify its parent is reachable on the destination
before continuing. Preserve existing work and report `CERBERUS_DISPOSITION: BLOCKED`
if the destination or safe base cannot be verified.
