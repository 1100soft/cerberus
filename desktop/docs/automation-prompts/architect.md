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

If called with validation findings, correct only the documented problems and
report any decision requiring the user. Leave the application worktree, source
code, remotes and publication to the existing delivery workflow.
