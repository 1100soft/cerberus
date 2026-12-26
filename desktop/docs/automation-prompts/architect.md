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

For a combined delivery, start from the exact implementation SHA approved by
Review, even while it is still local. If no documentation update is needed,
leave the checkout clean with HEAD at that SHA. Otherwise create one
documentation-only commit with that SHA as its direct parent. Leave the
checkout clean so Cerberus can verify the exact candidate and route it for
architecture review. When repairing that candidate, amend only the rejected
documentation commit and keep the original implementation parent. Leave push
and integration to the delivery automation.

Review's architecture verdict and justification are context for this task.
Confirm the actual architectural consequences against the approved snapshot.
If the decision is already documented, leave HEAD unchanged and report no change.
