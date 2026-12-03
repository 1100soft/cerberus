# Next implementation batch for automation topology

The [topology decision](automation-topology.md) defines the accepted behavior.
Deliver the following steps in order. The first graph uses the existing saved
definitions and workflow format.

## 1. Derive a project graph from saved definitions

1. Start with [automationDefinition.ts](../src/lib/automationDefinition.ts)
   and [handoffNames.ts](../src/lib/handoffNames.ts). Extract structured
   producer and consumer evidence for both the graph and pairing warnings.
   Preserve the existing diagnostics and use the scheduler to verify the
   semantics of generated handoffs.
2. Build a pure derivation operation with explicit inputs for normalized
   definitions, the project catalog, selected project ID, and manual-run
   eligibility facts. Obtain those facts through the existing manual-run
   eligibility path. Represent unresolved eligibility while checks are pending.
3. Return stable automation and edge identities, disabled status, the matching
   trigger and condition set for each edge, and enough evidence to explain
   potential routes. Keep distinct branches, unmatched outputs, and isolated
   automations visible. The model must support fan-in, fan-out, and cycles.
4. Use `architecture-reviewed` as the first end-to-end fixture. A producer
   with a qualifying approval output and project limit has a potential
   connection only inside that limit. Its generated payload carries no trigger
   flags, so a consumer requiring a flag needs another compatible producer.
   Cover ordinary named and conditional handoffs, legacy and live project
   scope, manual eligibility, disabled definitions, and multiple condition sets.

Proceed to rendering after the model fixtures pass. Keep graph derivation free
of scheduling and persistence side effects.

## 2. Build the Automation panes

1. Replace the card list with compact rows showing all saved automations. Keep
   existing definition actions reachable. Use the shared project selection
   for the graph and keep the list available when no project is selected.
2. Render the derived graph and open the existing editor from either a list
   row or a graph node. Recompute from the saved definition after an edit.
   Ensure that a late eligibility result for a previous project cannot update
   the current graph. Choose layout and ordering that work for large branched
   graphs and cycles. Sorting controls and inferred grouping remain optional.
3. Verify equivalent edits through the GUI and the existing
   [workflow apply interface](automation-config.md). Extend that interface if
   a new editing operation requires it. Graph rendering has no CLI deliverable.
4. Verify project switching, access to out-of-project rows, edit/save from both
   panes, keyboard access, and internal scrolling on large graphs. Follow the
   [desktop viewport rules](../AGENTS.md) at 100%, 140%, and 150% zoom, including
   the native minimum and wide, short windows.

## Follow-up batch for potential outputs

Agree on the canonical workflow representation, mixed-format import behavior,
versioning, and commit/email filter semantics before changing the editor or
schema. Preserve legacy handoff round trips, including conditional outputs and
unchanged names. Cover output edits through the GUI and workflow interface.
Verify at the scheduler boundary that changing a declared commit or email
output leaves execution eligibility and dispatch unchanged.

## First batch implementation

The [graph model](../src/lib/automationTopology.ts) derives routes from the
saved definitions and the selected project. Separate approval outputs and
condition sets retain separate edge identities. Graph nodes remain editable
while mailbox eligibility is pending. The project selector uses the dashboard
selection, and both panes open the existing editor. Workflow Apply updates
the same saved definitions that drive both panes.

The [model fixture](../scripts/check-automation-config.mjs) covers scope, cycles,
output compatibility, and stable edge identities. The
[handoff fixture](../scripts/check-handoffs.py) compares
`architecture-reviewed` edges with the runner's project-limited publication.
The [WebKit fixture](../scripts/check-automation-config-ui.py) exercises GUI
and workflow edits, project changes during pending eligibility, keyboard
selection, and independent pane scrolling at 100%, 140%, and 150% zoom.

## Architect review requested · 2026-12-03

I ran the graph derivation against the six projects in the live workflow export
and compared the output with the scheduler. The model fixture passed. The
handoff wiring generally agrees with the definitions. Mountlet’s completed runs
also confirmed Integrate → Publish → Release publish. Review’s three possible
approval outputs correctly show separate paths to Architect. The release-ready
and triage edges correctly indicate uncertainty about required output flags.

### Correct before evaluating the graph layout

- **Apply mailbox eligibility to scheduled jobs.** Floating Desktop, InDEx, and
  CI have no configured mailbox, but all three graphs show Email injection
  guard → Email triage. The [graph derivation](../src/lib/automationTopology.ts)
  receives eligibility facts only for manual jobs. The
  [scheduler](../src/lib/savedPrompts.ts) applies `mailboxEligible` to scheduled
  jobs too. Use the same mailbox requirement and project eligibility facts.
  Keep definitions editable and distinguish pending eligibility from confirmed
  ineligibility. Verify that the email route is unavailable without a configured
  mailbox, becomes available after configuration, and ignores late results
  from another project.
- **Show filters only on the condition set they govern.** Review’s handoff edge
  currently says “ordinary commit.” Review has separate handoff and commit
  alternatives, and `recordConditionEvent` checks `commitContent` only for commit
  events. Make edge evidence and labels reflect the matched condition set.
  Add a fixture for Review’s handoff OR ordinary-commit rule and verify that the
  handoff edge carries no ordinary-commit requirement.

### Keep in scope for later batches

The current model derives handoff edges. CI fix → Review and Architect →
Architect review depend on commits. Email triage → specialists depends on
messages moving into watched folders. These routes need the planned potential
outputs model. When showing competing email triggers, represent precedence as
well. In 1100, Email expense outranks Email injection guard for matching
recipients, while other Inbox mail can still reach the guard.
