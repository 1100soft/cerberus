# Batch 4 — compact prompts and operational reporting

Suggested agent: GPT-6 Luna Extra High after contracts are stable. Grok 4.7
may independently critique prompt clarity. Escalate native contract changes
to the responsible implementation agent.

## Owners and deliverables

Read the minimal Review verdict from Batch 2a. Do not redefine that schema.
Prioritize the actual verdict omission reported in the Batch 2b coordinator
acceptance: several approved live Review handoffs had the rubric in the prompt
but lacked reviewVerdict. Make this field prominent and compact in the approval
contract, preserve the conservative fallback, and measure completeness separately
from architecture decisions. Verify exact handoff writing and receipt provenance.
Read desktop/docs/automation-prompts (including release and CI contracts),
handoffs.md, automation-config.md, and the implementation handoffs from batches
1–3. Trace automationOutput.ts, automationDefinition.ts, automationTypes.ts,
handoffNames.ts, automationLogs.ts, automationNotifications.ts, agentOutput.ts,
cerberusAgent.ts, savedPrompts.ts, automation-config.schema.json and relevant
renderers. Compare versioned templates with read-only live definition export;
do not copy user-specific paths, IDs, provider details or secrets into templates.

1. Inventory repeated policy clauses and move only mechanically enforced
   invariants out of prompts. Retain instructions needed for judgment, scope,
   authorization, security and failures. Each prompt states task, permitted
   effects, immutable input reference, verdict/output schema, and exceptions.
2. Use versioned compact handoff contracts with typed fields: exact SHA/run,
   evidence references, findings, disposition, architecture decision and release
   plan when applicable. Reuse existing handoff outputs/flags and project
   scoping. Provide compatibility parser for old payloads; never infer missing
   authorization. Align graph, editor, CLI and file schemas with real outputs.
3. Rewrite Review for implementation quality and durable architecture signals,
   Revise for actionable findings, CI fix for meaningful source failure,
   delivery fallback for conflicts, Architect for material decisions, and
   Correct failed automation for configuration-only reasoning. Preserve release
   documentation and original authorization chain.
4. Structured verdicts drive routing. Routine final display: status, reference,
   result, remaining action if any. Render from verified native receipts where
   possible. Keep details and trace inspectable in logs; avoid copying every
   prior response, raw diff or full prompt into new messages. Load referenced
   evidence only when needed; retain bounded diagnostics and provider usage
   where already available. Do not add an agent solely to summarize logs.
5. Review release scripts and prompts: Release remains manual deterministic
   entry, agent for necessary docs/complex preparation, publication after
   verified release-ready. Preserve enabled/disabled intent when replacing
   templates. Autosave, commit reminder and CI pass are covered in the separate
   maintenance assignment; incorporate its results without duplicating changes.
6. Update versioned templates, docs and migration examples. The coordinator
   applies live changes only after contract and end-to-end verification.

## Acceptance fixtures

Representative old/new handoffs, exact release propagation, no architecture
loop, correction and publication fallback, already satisfied and blocked
verdicts, no duplicate dispatch, graph output matching actual routes, no
loss of diagnostic detail, unchanged user settings. Record prompt/response
byte counts before/after, invocation counts and actual token data when
available; avoid arbitrary character targets that remove necessary safeguards.

Run npm run build, check-automation-config.mjs, check-automation-inputs.mjs,
check-saved-prompts.py, check-handoffs.py, and relevant workflow/graph and
release script fixtures. Validate script syntax and isolated Git release paths.
