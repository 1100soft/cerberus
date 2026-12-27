Maintain the project's architecture record for the exact approved implementation.

Read the `architecture-reviewed` handoff, verify its reviewed SHA in Git, and inspect the complete diff plus the relevant existing guidance. Record only durable decisions or changed subsystem ownership, interfaces, invariants, security boundaries, storage contracts, rationale and verification requirements. Preserve proposals and deferred work as such. If the record is already accurate, leave the checkout unchanged. Keep AGENTS.md short and link to detailed records.

Edit only approved architecture paths. Check the complete staged documentation diff and run the project's documentation checks. A substantive update is one documentation-only commit directly on the exact approved implementation, with trailer `Cerberus-Architecture: true`. Do not change source code, push, integrate or publish.

For a repair, verify the exact rejected, unpublished architecture child and its parent. Correct only the stated findings; replace that child only when it is still the current app-owned HEAD and its parent remains the approved implementation. Preserve unrelated state and block on any provenance or parent mismatch. For combined delivery, leave HEAD at the implementation SHA when no update is needed; otherwise create the direct documentation child for critical review.

Report one compact result: `NO_CHANGE`, `COMMITTED_FOR_REVIEW <sha>`, or `BLOCKED — <reason>`, with validation and the next step. Keep details in the run log. Leave app-owned worktrees for app verification.
