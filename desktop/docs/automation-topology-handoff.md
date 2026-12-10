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

## Next batch · Correct route evidence and verify the graph

### 1. Apply project mailbox eligibility to scheduled routes

- Use the shared `automationRequiresMailbox` rule and the same enabled
  mailbox configuration fact as `mailboxEligible` in
  [savedPrompts.ts](../src/lib/savedPrompts.ts). Apply it to both endpoints of
  each potential route, including scheduled handoff stages. Preserve the
  existing manual account eligibility checks and keep the scheduler's own
  checks in place.
- Read the mailbox configuration once per relevant project through the
  existing configuration API and pass the result into the pure graph model.
  Distinguish checking, confirmed unavailable, and a failed read. Keep
  definitions editable and make an unavailable route visibly unavailable.
  Revalidate after a configuration change and discard results superseded by
  a project switch or a newer read.
- Extend the model and WebKit fixtures. Use the same email chain in a
  project with an enabled mailbox and one without it. Check both producer
  and consumer gating, configuration changes while the graph is open,
  failed reads, and a delayed response after switching projects. Check
  that unrelated handoff routes stay available.

### 2. Scope route evidence to the matched condition set

- Build edge evidence from the condition set identified by the matching
  handoff input. Attach commit content and mailbox folder or recipient
  filters only when that set includes the corresponding trigger. Use
  scheduler behavior for branch restrictions, which can apply to a handoff
  path as well. Keep the renderer driven by the evidence returned by the
  model.
- Add regression cases for Review's handoff OR ordinary-commit alternatives
  and for a handoff AND ordinary-commit set. The first handoff edge carries
  no ordinary-commit requirement and the second does. Verify both model
  evidence and rendered labels. Cover an analogous email alternative and
  a branch-restricted handoff.

### 3. Recheck the reviewed projects before evaluating layout

Rerun the model, scheduler handoff, and WebKit automation fixtures. Repeat
the review against the same six project configurations where available.
Confirm unavailable email routes for Floating Desktop, InDEx, and CI if
they still lack enabled mailboxes. Check Review's labels and preserve its
separate Architect routes, Mountlet's release chain, and uncertain flag
matches. Use the corrected graphs to evaluate readability, keyboard
access, and scrolling with branched routes at the supported viewport
sizes and zoom levels. Record the configurations and checks exercised.

### Proposed follow-up · Declared commit outputs

Once the correctness checks pass, start Potential outputs with declared
commit effects. Use CI fix → Review as the first existing workflow example.
Agree on the canonical workflow representation, versioning, and mixed
legacy/new import handling before changing storage. Exercise saves through
the shared editor and workflow apply interface, including legacy handoff
round trips. Verify that adding or removing a commit declaration changes
the graph and leaves execution eligibility and dispatch unchanged.

For a later email slice, define how a message moved into a watched folder
is represented and how the graph explains competing triggers. Use 1100's
recipient-specific expense route and general Inbox guard to verify how
precedence is shown.

## Route evidence verification · 2026-12-03

Rechecked the six projects in the local workflow export against their saved
mailbox settings. Email injection guard → Email triage is available in
Cerberus, Mountlet, and 1100. It is marked unavailable in Floating Desktop,
InDEx, and CI. The definitions remain editable in each graph.

Review's handoff edges carry the branch restriction and omit the ordinary
commit filter from the separate commit alternative. The graph preserves all
three Review → Architect approval routes, Mountlet's Integrate → Publish →
Release publish chain, and the uncertain flag matches on release-ready and
triage outputs.

The model fixture accepts the application data directory as an optional
argument to repeat this read-only review. The WebKit fixture covers enabled
and missing mailbox configurations, read failures, project switches, and
overlapping refreshes. It also checks rendered filters on standalone and
composite handoff conditions and exercises keyboard selection and internal
scrolling in a branched graph.

The WebKit checks passed at 900 × 620, 1100 × 700, 1720 × 1080, and
2200 × 700 at 100%, 140%, and 150% zoom.

### Independent acceptance check · 2026-12-03

Both corrections passed. I reran the model fixture against the six live
saved definitions and mailbox settings. The graph keeps the email definitions
editable and marks Injection guard → Email triage unavailable for Floating
Desktop, InDEx, and CI. It shows the route as eligible for Cerberus, Mountlet,
and 1100, with the `screened` flag still required. Here eligibility means an
enabled mailbox is configured. It does not establish server health or confirm
that an agent emitted the required flag.

Review’s handoff edges retain the branch exclusions and omit the
ordinary-commit filter from its separate commit condition set. A composite
handoff AND commit fixture retains that filter. Each project still shows
the three distinct Review → Architect approval routes. Mountlet retains
Integrate → Publish → Release publish and the latter edge still indicates
uncertainty about the required release flags.

The automation configuration WebKit fixture and scheduler handoff fixture
both passed on rerun. The WebKit fixture exercised pending, missing, failed,
and refreshed mailbox reads, including stale results after project switches,
and checked the rendered condition labels. I found no regression in the two
corrected behaviors.

The remaining gap is coverage beyond handoffs. The graph still cannot show
the commit-triggered CI fix and Architect paths or the mail-move paths to
specialists. Keep these in the planned Potential outputs follow-up. Assess
whether mailbox-blocked paths need a stronger visual distinction from
unknown-flag paths during the layout pass. Both currently use dashed lines,
while the expanded route details distinguish the states.

## Next batch · Declare potential commit outputs

The independent acceptance check closes the route evidence corrections. Add
one graph-only declaration, **May commit**, to the shared automation editor.
Use CI fix → Review as the first workflow example. Keep email outputs for
a later batch, when mail moves and recipient-based precedence can be
represented together.

### 1. Confirm the workflow contract

- Proposed storage for this slice is an optional `declaredOutputs` array
  accepting one `{ "kind": "commit" }` entry. Keep `emitsHandoffs` as the
  existing runtime handoff field. The two fields can coexist and describe
  different outputs. Omission means no declared effects. Reject duplicates,
  unknown kinds, and unsupported hints. Defer a unified persisted output
  format until there is a concrete reason to migrate handoffs.
- Confirm versioning before coding. Prefer an additive workflow field if
  supported readers and writers preserve it. The current parser rejects
  unknown fields, so document older-reader behavior and choose an explicit
  compatibility boundary if needed. Check full configuration import/export
  and versioned apply requests independently. An older edit path must never
  silently strip a stored declaration.
- Update the [workflow schema and interface docs](automation-config.md)
  alongside shared validation. Preserve legacy handoff names and conditional
  markers. Apply declarations through the existing workflow file operation
  with its conflict and durability checks.

### 2. Derive and explain potential commit routes

- Extend [automationTopology.ts](../src/lib/automationTopology.ts) to match
  a declared commit output to each eligible project condition set containing
  a commit trigger. Preserve distinct sets, endpoint availability, stable
  identities, and unmatched outputs. Leave existing handoff routes intact.
- The first declaration carries no branch or commit classification. Show
  consumer restrictions and additional required conditions as route
  evidence. A declaration alone cannot satisfy those requirements. Use the
  scheduler's condition semantics for both ordinary and architecture commit
  alternatives. Keep declared evidence separate from scheduler inputs.
- In the shared editor, show the commit control alongside the existing
  handoff controls under **Potential outputs**. Both panes open that editor
  and rederive the graph after a successful save. In the graph, label the
  declared effect and make unavailable routes distinguishable from routes
  with unknown compatibility in the collapsed view, using more than color.
  Preserve the detailed reason and keyboard access.

### 3. Verify through the normal entry points

- Use a fixture for CI fix → Review. Verify that the edge appears after a
  declaration and disappears after removal. Exercise a scoped-out consumer,
  unknown branch and classification, multiple condition sets, composite
  conditions, and an unmatched declaration. Check that existing approval
  and release handoff paths keep their identities.
- Add and remove the declaration through the shared editor and workflow
  apply. Cover legacy round trips, combined handoff and commit declarations,
  invalid declarations, stale edits, and successful reload after restart.
  Verify the same graph result for equivalent saved definitions.
- Exercise a scheduler fixture with identical event inputs with and without
  the declaration. Compare event eligibility and dispatch, including the
  existing definition-save invalidation behavior. A declaration publishes
  no event and contributes no scheduling rule.
- Recheck keyboard navigation, labels, and scrolling on the reviewed branched
  graphs at the [desktop viewport sizes and zoom levels](../AGENTS.md).
  Verify that mailbox-blocked and unknown-flag routes can be distinguished
  before expanding their details.

## Commit declaration verification · 2026-12-03

**May commit** is available under **Potential outputs**. The workflow interface
uses version 2 when declarations are present and protects them from version 1
replacement. Version 1 patch requests still work for unrelated definitions.
See the [workflow version rules](automation-config.md#workflow-versions-and-potential-commit-outputs).

In the six-project read-only review, adding the declaration to CI fix in
memory produced a potential edge to Review in every project. Each edge
retained Review's ordinary commit and branch requirements. The review
compared handoff edge identities before and after the declaration.

The scheduler fixture dispatched the same event context with and without a
declaration. A declaration saved between partial events followed the existing
definition-save invalidation rule. The WebKit fixture exercised adding and
removing it through both the shared editor and Workflow Apply, including a
reload and a concurrent editor save. The graph shows dotted mailbox-limited
connectors and dashed uncertain connectors, with text on the collapsed output
summaries. The checks passed at 900 × 620, 1100 × 700, 1720 × 1080, and
2200 × 700 at 100%, 140%, and 150% zoom.

### Live configuration and independent review · 2026-12-03

Applied workflow version 2 through the local Workflow Apply interface. Enabled
**May commit** for CI fix, Revise, Integrate, Publish, the Release preparation
agent, Architect, and Architect repair. These prompts can create or amend
commits that the scheduler is expected to review. The release scripts’ internal
release commits and the autosave scripts are outside this review chain.
The update changes only Potential outputs metadata.

The saved export produces 21 potential commit edges per project, with all 17
handoff edge identities unchanged. CI fix, Revise, Integrate, Publish, and
Release preparation point to Review’s commit condition with the ordinary
classification and its exclusions for main and autosave branches. Architect
and Architect repair point to the architecture review and repair commit
conditions. The updated live fixture verifies the saved CI fix edge directly
when the declaration is present.

**Remaining inference gap.** Five ordinary producers each also get a potential
edge to Architect review and Architect repair. The runtime requires qualifying
commit provenance for these two consumers. Both specify `project-architect`,
which matches Architect and its reusable Architect repair session group.
CI fix → Architect review is a clear example of an edge that cannot dispatch
from CI fix’s own provenance. Show the producer restriction as route evidence
and exclude known mismatched producer identities using the same ID and session
group rule as the scheduler. Keep branch, changed paths, and Git diagnostics
uncertain when the declaration supplies no evidence for them. Add a fixture
that denies CI fix → Architect review and retains Architect repair →
Architect review through its session group.

Defer layout changes and email-move outputs. Keep declared output evidence
separate from runtime event creation and dispatch.

## Next batch · Complete route inference through human review

The commit declaration passed verification. Start with the provenance gap
from the live review, then add mail-move declarations and assess the complete
graph. These steps can be implemented and tested together. Bring the result
to human review once the acceptance checks below pass.

### 1. Match architecture commit provenance

- Share the scheduler's producer identity predicate with the graph. A
  producer qualifies by automation ID or by its session group when it reuses
  a session. Apply this only where runtime classification requires that
  provenance. Show the restriction on surviving edges. Keep branch, changed
  paths, and Git diagnostics uncertain where a declaration supplies no facts.
- Verify that CI fix → Architect review and the corresponding repair false
  positives disappear, while Architect repair → Architect review survives
  through the reusable session group. Include a group match without session
  reuse, an exact ID match, and ordinary commit routes. Recheck the six-project
  export and preserve the existing handoff edge identities.

### 2. Add declarative mail-move outputs and explain precedence

- Extend the versioned `declaredOutputs` contract with a mail-move output
  carrying a destination folder. Reuse the mailbox tree picker and mailbox-wide
  folder path representation. Allow distinct destinations, validate duplicates
  centrally, and preserve existing handoff and commit outputs. Settle the
  compatibility behavior for readers that support commit declarations only.
  An unsupported declaration must fail explicitly or be preserved across edits.
- Match destinations against the selected project's On email condition sets
  using the existing folder resolution semantics, including server delimiters
  and legacy paths. Keep unmatched outputs visible and distinguish a known
  mismatch from unresolved folder facts. Apply the existing project scope and
  eligibility rules. A move does not imply a known recipient or satisfaction
  of any additional trigger conditions.
- Explain precedence using the scheduler's competition rules and ordering.
  For 1100, show that the expense rule takes precedence when the recipient and
  other requirements match, while other Inbox mail can still reach the guard.
  Keep both potential paths when recipient evidence is unknown. Cover the
  scheduler's behavior when a competitor is disabled or ineligible.
- Save through the shared editor and workflow apply interface. Update the
  schema and workflow documentation together. Verify add, change, removal,
  reload, stale edits, and round trips with existing declarations and legacy
  handoffs. Compare scheduler dispatch with and without declarations using
  identical events. A declaration does not move mail, send mail, or supply
  runtime event inputs.

### 3. Verify complete chains and prepare the human review

- Run the model, workflow, scheduler, and WebKit fixtures. Check Review and
  Architect provenance routes, Mountlet's release chain, email triage →
  specialists, and 1100's competing Inbox paths. Use existing declarations or
  fixture copies for review examples. Applying new declarations to live
  workflows is a separate decision.
- Check readability on the reviewed projects and a dense branched fixture.
  Include cycles, route evidence, keyboard access, and independent scrolling
  at the supported viewport sizes and zoom levels. Make targeted presentation
  fixes for demonstrated problems. Keep optional grouping, larger layout
  changes, and direct edge editing outside this batch.
- Record the results and any remaining uncertainties in this handoff. Bring
  representative views of the release, architecture, and email chains to
  human review. Ask the reviewer to assess whether the route evidence and
  precedence are understandable and whether the proposed declarations reflect
  the intended live workflows.

## Human review · Provenance and mail routes

The six-project export review excludes CI fix from the architect-only review
and repair commit routes. Architect and Architect repair qualify by exact ID
and reusable session group respectively. Ordinary Review routes retain their
existing branch and classification requirements. All three Review → Architect
approval handoffs and the Mountlet release handoff chain remain present.

The 1100 examples use copies of the saved definitions and a representative
folder tree constructed from the saved paths. The Inbox example adds a
hypothetical move to show precedence. It represents a routing case for review.

### Release · Mountlet

```mermaid
flowchart LR
  I[Integrate] -->|conditional publish| P[Publish]
  P -->|conditional release-ready| R[Release publish]
```

The Release publish edge still requires its handoff flags. The output evidence
leaves those flags uncertain.

### Architecture · All six reviewed projects

```mermaid
flowchart LR
  CI[CI fix] -->|ordinary commit| R[Review]
  R -->|three separate approval routes| A[Architect]
  A -->|exact producer ID| AR[Architect review]
  P[Architect repair] -->|reusable project-architect group| AR
```

The Architect review edge shows the producer restriction. Branch, changed
paths, and Git diagnostics depend on the eventual commit.

### Email · 1100

```mermaid
flowchart LR
  T[Email triage] -->|move to Support| S[Email support]
  T -->|move to Reports| F[Email feedback]
  I[Potential move to Inbox] -->|recipient matches expense rule| E[Email expense]
  I -->|other eligible mail| G[Email injection guard]
```

The graph keeps both Inbox edges when recipient evidence is unknown. The
guard's edge explains that the expense rule takes precedence when its
recipient and eligibility requirements match. Other eligible Inbox mail can
reach the guard. Disabled or out-of-project expense rules do not preempt it.

Workflow version 3 protects saved mail destinations from older full proposals.
The model, schema, and workflow tests covered legacy handoffs and mixed
declarations. The scheduler fixture verified identical email dispatch inputs
with and without a declaration, plus recipient, enablement, and project scope
precedence. The WebKit fixture exercised the shared editor, keyboard folder
selection, add/change/remove, reload, and Workflow Apply in the branched graph
at 900 × 620, 1100 × 700, 1720 × 1080, and 2200 × 700 at 100%, 140%, and 150% zoom.

For review, check whether these route labels explain the restrictions and
precedence, and whether the proposed mail destinations reflect the intended
live workflows.

## Next batch · Focused chain presentation

Implement the [accepted graph presentation](automation-topology.md#accepted-graph-presentation)
over the current graph model. The previous checks established routing
behavior. Repeat human review in the running app after this batch.

### 1. Select from the list

- Make row activation select and highlight an automation. Keep Log and Edit
  independently accessible and preserve the existing log acknowledgement
  behavior on opening Log. Give selection keyboard support and expose its state
  to assistive technology. Check that row actions and existing reordering
  still work.
- Keep selection by automation ID and respect the shared project selection.
  Show the connected chains for that automation in the current project.
  Include isolated selections. If the selected automation is outside the
  project, explain that in the graph pane and keep the row selected. Handle
  deletion and initial selection predictably.

### 2. Lay out the focused graph

- Put the selected node at the center and bring it into view when selection
  changes. Follow incoming and outgoing routes with cycle-safe traversal.
  Place upstream above and downstream below, using unconditional paths to
  establish order when conditional routes form cycles. Document how the
  layout identifies an unconditional path from existing route evidence.
  Unknown evidence alone cannot establish unconditional order.
- Keep ambiguous groups horizontal when small and circular when larger.
  Choose the cutoff and spacing against representative chains. Use stable
  tie-breaking, and keep an unconditional loop visible with an anomaly
  indication so placement stays usable even with unexpected definitions.
- Keep route identity and condition evidence available when parallel routes
  share endpoints. Give each route an identifiable hit target or a keyboard
  accessible choice before opening the editor. Keep unavailable and uncertain
  routes visually distinguishable. Preserve internal scrolling and usable
  node spacing at the native minimum and higher zoom.

### 3. Navigate directly to the matching editor control

- Node activation opens the existing definition editor. Edge activation
  opens that editor at the source output or destination trigger and condition
  set, according to the nearer endpoint in the displayed graph. Define a
  deterministic midpoint tie-break. Use stable route evidence to resolve the
  target, including parallel approvals and repeated triggers across condition
  sets. For a scheduler-generated output, focus the setting that gives rise
  to it and identify the generated output.
- Hovering a node highlights it and identifies it in a tooltip. Hovering an
  edge highlights that route and the endpoint that would open. Update the
  tooltip when the pointer crosses to the other endpoint. Provide equivalent
  labels and highlights on keyboard focus and explicit keyboard access to
  both edge endpoints. Verify focus goes to the requested editor control and
  returns to the originating graph control when the dialog closes.

### 4. Verify the result in the app

- Cover ordinary chains, fan-in and fan-out, conditional return edges, small
  and large ambiguous groups, unconditional loop diagnostics, isolated
  nodes, and project changes. Verify both endpoint actions on edges, including
  parallel routes, self-loops, generated outputs, and multiple condition sets.
- Run the model, workflow, and WebKit automation fixtures. Check pointer
  accuracy, keyboard navigation, tooltip behavior, and internal scrolling at
  the [supported window sizes and zoom levels](../AGENTS.md).
- Bring actual app views of Mountlet's release chain, the architecture chain,
  and 1100's mail routes to human review. Use fixture copies for hypothetical
  declarations. The reviewer should be able to trace a route from the
  selected automation, tell why it can run, and open either endpoint's
  matching editor control.

### Focused chain review · 2026-12-04

These captures document the earlier selection-centered layout. The
[accepted graph presentation](automation-topology.md#accepted-graph-presentation)
records the subsequent node port and deterministic ranking rules, including
external entries and explicit conditional routes inside cycles.

The graph uses runtime evidence to establish unconditional order. Both
endpoints must be enabled. The route must be a handoff with a compatible exact
match, a single condition, no required flags or branch restriction, and a
ready mailbox. Conditional returns remain visible while firm paths establish
placement. Firm loops are marked on the affected routes. Ambiguous groups
with fewer than five peers use a row. Larger groups use a ring, with stable
ordering by automation ID.

Pointer activation compares distances to the two endpoints. Ties open the
source output. Self-loops use separate ports for the two endpoint actions.
Each route also exposes an explicit Output and Trigger action to the keyboard.

These WebKitGTK captures use the app's Automations panel and fixture copies
of saved definitions. The 1100 mail fixture uses simulated folder facts and
masks recipients.

- [Mountlet release chain with Publish selected](review-assets/focused-topology/automation-release.png)
- [Mountlet architecture chain with Architect selected](review-assets/focused-topology/automation-architecture.png)
- [1100 mail routes with Email triage selected](review-assets/focused-topology/automation-mail.png)
- [1100 mail route and precedence evidence expanded](review-assets/focused-topology/automation-mail-evidence.png)

During human review, trace each chain from the selected automation, check
what allows each route to run, and open the corresponding editor control
from both endpoints.

### Current implementation · 2026-12-04

Selecting an automation opens its connected chain for the shared project.
The layout keeps its ranks when selection changes. It places independent
feeders and fan-out destinations in rows, then compares node arrangements
and grid routes. Source branches and shared input approaches draw once.
Other crossings use a gap in the vertical stroke. Conditional tracks use
half opacity. Automation type contours, highlight rings, and the legends
remain legible as the graph zoom changes.

The graph fits when opened and has a Fit graph to viewport control.
Panning and zooming remain available. Each track section shows a tooltip
with the routes that use it. Pointer and keyboard actions open the
matching editor endpoint and return focus on close. The editor lists
each output on its own row with a type dropdown.

An app-level worker warms graph previews while idle and persists them
in IndexedDB. It compares nodes and routes per connected chain and
reuses unchanged geometry. The graph pane reads the cache and shows a
pending message for a chain awaiting its first build or refresh.

The production build, topology and workflow checks, and WebKit fixtures
passed. The cache fixture covers prewarming with the graph closed and
hydrating a persisted chain in a fresh, busy session without a build.
The current Review capture shows the fitted graph and type legend.
[Mountlet Review chain](review-assets/focused-topology/automation-review-cached.png)

### Deferred improvements

- Indicate automation groups in the list and provide an optional
  group-based sort. Keep the existing order available when the sort
  is off.
- Add an optional project filter to the automation list using the
  shared project selection.
- Add context menus to graph nodes and arrows, with commands relevant
  to the automation or route under the pointer.
- Link hover feedback between list rows and their graph nodes when
  both are visible.

## Editor ownership extraction

The Automation page owns list selection and order, graph selection, and the
editor request. The New button and prompt-to-automation event supply create
requests. List buttons, the context menu, and graph nodes and endpoints
supply edit requests. The editor owns initialization, draft validation,
save-on-navigation, cancellation, and control focus. Graph requests keep the
originating control and use the selected list row as a fallback if it disappears.

Editor saves and list mutations use `savePrompt`. Workflow Apply and the
file inbox validate their proposals and use `replaceAutomationConfiguration`.
Both operations reach `publishDefinitions`, which owns persistence and runtime
invalidation. This batch keeps both operations and their concurrency checks
in place, including legacy condition and output handling.

The saved-prompts, configuration, and automation-actions WebKit fixtures passed.
They exercised App and Project editing, imported drafts and cancellation, legacy
Git initialization, graph endpoints and return focus, save failures, and retry
behavior. The workflow configuration check covered file patches, legacy
definitions, and stale revisions. The desktop production build passed. This
batch changed no native code.
