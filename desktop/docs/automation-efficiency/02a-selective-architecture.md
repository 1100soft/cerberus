# Batch 2a — selective architectural maintenance

Suggested agent: GPT-6.2 Sol Medium. Depends on Batch 1's delivery contract.
Keep the existing separate interactive and automation Architect sessions for
this batch. Session unification is independently deliverable in Batch 2b.

## Owners and deliverables

Trace savedPrompts.ts, architectureWorkflow.ts, architecture_commit.rs,
automationDefinition.ts, automationOutput.ts, handoffs.rs, automationTypes.ts,
and the Review and Architect templates. Read the graph/editor and schema
contracts and Batch 1's delivery/approval contract.

1. Introduce a minimal versioned Review verdict at the approval boundary.
   Include reviewed SHA, disposition (approved, revise, blocked), verified
   approval reference for delivery where applicable, findings for revise/blocked,
   architecture disposition (none, needed, uncertain) and a short justification
   for the architectural decision. The native delivery contract remains the
   authority for destination, ancestry and release continuity. Validate the
   verdict at intake; legacy or absent architecture disposition takes the
   existing maintenance path. Keep Review's existing approved handoff routes
   compatible until migration. Update graph, editor, CLI and file definitions
   through their owners in the same batch.
2. Provide the Review agent a concise decision rubric. Material changes to
   subsystem ownership, external interfaces, architectural invariants,
   security boundaries, storage contracts, or durable design decisions require
   architectural assessment when documentation is missing or affected.
   Routine implementation, test and typo changes or decisions already recorded
   can bypass it. Inspect actual change and project guidance; file paths alone
   cannot prove absence of architectural significance. When uncertain, maintain
   the current Architect route.
3. Route approved ordinary fast-forward work with architecture disposition
   none directly to native delivery. Needed/uncertain work goes through
   Architect. No-change maintenance returns the exact approved implementation
   unchanged; do not manufacture documentation commits. Preserve locally
   approved work without publication intent and release preparation approval.
4. Reuse native architecture commit checks for provenance, eligible paths,
   parent, diff diagnostics, local links and applicable documentation checks.
   Allow mechanically validated routine documentation under explicit policy;
   critical invariants, project-wide agent instructions and unresolved
   contradictions retain semantic review. Repair the exact rejected,
   unpublished child while preserving the reviewed parent. Prevent recursive
   architecture-only triggers.
5. Evaluate the rubric on representative past diffs (including genuine durable
   decisions, no-change maintenance, correction, release and architecture-only
   commits). Use a fixture corpus with expected dispositions and native routing
   tests. At rollout, record none/needed/uncertain frequency and sample bypassed
   approvals for missed architectural implications, as well as Architect
   no-change rates. Compare equivalent workloads; no arbitrary skip quota.
   If uncertain/needed is overused, revise the rubric based on observed cases
   without weakening the fallback for genuinely ambiguous decisions.

## Acceptance fixtures

Ordinary approved fast-forward uses one model invocation and native delivery.
Substantive architecture changes, divergence, revision, ambiguous approvals
and releases retain required stages. Test missing/malformed verdict, legacy
handoff, provenance mismatch, local-only work, no-change maintenance, rejected
architecture child and repair, restart and duplicate output. No regression to
authorized destination or release flags.

Run cargo fmt --check, cargo check/test, npm run build,
check-saved-prompts.py, check-handoffs.py, check-automation-config.mjs,
check-automation-actions.py and graph/workflow fixtures as applicable.
