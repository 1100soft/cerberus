# Automation topology

## Accepted design

The Automation page will have two panes. A compact list shows all saved
automations, including those outside the selected project. A directed graph shows
the configuration for the project selected in the shared app state. Both panes
edit the same saved definition through the existing editor and validation.
List sorting and grouping can help users scan large sets of automations.

Build and verify the project graph model before building the visualization.
A graph derived from saved definitions can show branches and dependencies before
any runs exist. Project scope matters because one automation can participate in
several graphs and handoffs are routed within a project. The run-level handoff
trail continues to show actual execution lineage.

The graph is an in-app projection. CLI parity applies to the automation
operations available from either pane, including definition edits and saving
potential outputs. Use the workflow file interface where it supports the same
operation, and extend that interface when a new operation needs it. Both entry
points share validation and save behavior. The graph itself needs no CLI
command or export in this batch.

An authoritative file, with configurable automatic updates when its source
state changes, can supply current state needed by off-app operations. Add state
to that interface when a concrete operation needs it. Derived graph data is
outside its scope.

Infer handoff connections from configured producers and consumers. The output
editor should also let users declare potential effects such as commits and
email. These declarations contribute graph connections only. For example, if B
emits a handoff consumed by C, the configuration gives B → C. If B also declares
that it may commit, the graph can show B → A when A watches commits in that
project. Saving the declaration does not create a commit, send mail, publish a
handoff, or change scheduling. Handoff outputs retain their existing runtime
semantics.

## Accepted graph presentation

Selecting a row in the global automation list selects the automation. A
separate Log action opens its log. The graph follows both incoming and outgoing routes from the selected
automation within the shared project. An isolated selection shows one
automation node and any of its event nodes.
Opening a connected graph fits it to the viewport. Use Fit graph to
viewport to restore the overview after panning or zooming. Drag the graph
background to pan. The mouse wheel zooms around the pointer.

Rank nodes by the longest remaining path to a leaf, then by how far they
are from a root. Give independent direct successors of the same automation
a shared row. A shorter branch can end on that row while a sibling branch
continues below. Within each row, try different horizontal orders and align
independent feeders with their destinations. Use automation IDs to keep
the search deterministic. This places A and E
above D, then B, then C and F, for the
chains A → B → C, D → C, and E → B → F.

Within a cycle, rank from entry points. An automation can be an entry if
one of its condition sets can run from an external event, such as an
ordinary commit, or if it has an incoming route from outside the cycle.
An explicit handoff from an outside entry can lead to an automation that
also has its own external trigger. Show an event in the row above its
target, alongside the target's direct predecessors. For Review, the
Release script sits above the Release agent, and the agent shares the row
above Review with CI fix and the Commit event.
Keep unconditional precedence, then add explicit handoffs and
producer-scoped commit routes outward from the entries. Routes between
peers the same distance from an entry can run sideways. A producer-scoped commit depends
on that automation's output. Return routes remain visible, and
unconditional loops are flagged as anomalies.

Arrows start and end at the middle of a node edge. The top accepts input
from nodes above it and the bottom sends output to nodes below it. Routes
within a row and routes going upward use the left or right sides. A return
can also join a top input. A node edge serves one direction, and
self-loops use separate input and output ports.

Place nodes and arrow tracks on an invisible grid with one grid line
between neighboring nodes in the default layout. Use rounded right
angles and route around nodes. Arrows can share their initial path from
one output port or their final approach to one input port. Elsewhere they
cross at right angles, with a gap in the vertical arrow. Draw each
shared segment once at full opacity when any route on it is unconditional
and half opacity when all routes on it are conditional. The corner
legend shows both styles. Use app zoom for stroke width, arrowhead size,
corner radius, and crossing gaps. Clamp a bend or gap only where adjoining
features leave too little room. Conditional and unconditional routes between the same
two nodes leave by separate output ports and merge at the input. Compare
arrangements and routing orders by how many routes fit, then by crossings,
turns, and length. Try wider spacing when it helps clarify the routes.

The app warms graph previews independently of the Automations page.
When the app is idle, a worker derives topology, ranks nodes, and routes
the arrows. Each project keeps its connected chains in a versioned
IndexedDB cache across sessions. The worker reuses a chain whose nodes
and routes have the same visual data. Definition edits, changed
eligibility, and changed routes refresh affected chains. Editing a
prompt body or updating run history leaves the cached geometry intact.
Opening the graph reads the cache. A cold or invalidated chain shows a
pending preview until the background worker finishes.

Automation nodes have a 2:1 aspect ratio. Center the name and wrap it to
two lines when there is room, with an ellipsis when it still overflows.
Graph zoom changes the available label space. Labels and highlights
use app zoom for their size. Contour colors identify agents, scripts,
and notifications in the legend. The highlight draws a separate outer
ring so the contour remains visible.
Event nodes use the same text treatment in an ellipse. Each independently
triggerable condition set gets an event node with its filters, where
applicable. Clicking the event opens that condition in the editor.

Show one arrow for each output reaching a destination.
The generated `architecture-reviewed` handoff is one output regardless
of which approval produced it.

For eligible ordinary fast-forward publication, a validated schema-1 Review
verdict with architecture disposition none allows direct native delivery.
Needed, uncertain, missing or legacy dispositions retain the existing
Architect route for staged approvals. A clean checkout still at the approved
implementation releases the original approval immediately. A documentation
update must be one architecture-only commit directly on the approved
implementation. Cerberus checks the Git diff, sends the commit to Architect
review, and routes required fixes back to Architect repair. The approved
candidate goes to the original delivery route and destination. Local-only,
legacy approvals already in flight, and release contracts keep their existing
semantics. If a staged architecture step is disabled or absent, ordinary
approvals deliver directly. The project graph shows conditional direct delivery alongside Architect and Revise while the staged workflow is active. Release approval retains its existing exact-SHA route. A delivery agent that cannot proceed reports
`CERBERUS_DISPOSITION: BLOCKED` as a standalone line so the run enters recovery.

Click a graph node to open its editor. Clicking an edge near its source opens
that automation's matching output. Clicking near its destination opens the
matching trigger and condition set. Keyboard navigation highlights the
arrow and its editing endpoint. Pointer hover on a track shows
one source → output → destination line for each route on that section.
Clicking a track opens the editor without a focus outline or highlight
in the graph. On a focused arrow, Left selects the output, Right selects
or cycles through matching triggers, and Enter opens the selected endpoint.

The definition editor's Output section has one row per output. Use Add
output and select the row's type. Handoffs accept one name with suggestions
and preserve parentheses for conditional names. The Manually specified
category in the dropdown contains May commit and May move mail.

## Derivation requirements

- Derive the graph for any known project from normalized saved definitions and
  the project catalog. Use saved automation IDs for node identity. Represent
  disabled definitions as disabled so users can inspect and edit them.
- Match explicit, legacy single-project, and live project scopes using shared
  eligibility rules. Manual automations choose a target at run time. Their
  project membership must reflect manual run eligibility, including account
  requirements where applicable, rather than assuming the saved event watch
  scope applies. Keep the global list available without a selected project.
- Preserve the matching trigger and the evidence for each edge. Include named
  and conditional handoffs, required flags, and the condition sets in which a
  trigger appears. Multiple conditions in a set may still need to be satisfied.
  Show branch, commit, or mail filters where they constrain a potential match.
  An unknown output detail leaves compatibility uncertain.
- Account for scheduler-derived handoffs such as `architecture-reviewed`.
  It is project-limited and requires a qualifying approval for a reviewed
  commit outside the configured architecture-only paths. Check the runtime and
  pairing helpers together when sharing logic. Pairing warnings summarize names
  and cannot on their own establish runtime eligibility or guarantee an emit.
- Keep distinct output branches and their evidence when they share downstream
  nodes. Allow fan-in, fan-out, cycles, and unmatched outputs. Keep existing
  missing-handoff diagnostics. Saving through either pane should update the graph
  from the saved definition.

## Implementation sequence

The [implementation handoff](automation-topology-handoff.md) specifies the next
batch: derive and verify the graph, then build the two panes over that model.
Potential outputs follow once the graph works with existing definitions.

## Proposed implementation details

1. Add a pure derivation module with stable node and edge identities. Verify
   existing configuration first, then render it alongside the compact list.
   Open the shared editor from graph nodes and list rows.
2. Generalize **Emit handoffs** into **Potential outputs**. A candidate
   representation is a tagged array with a named handoff and optional
   conditional flag, a commit declaration, or an email declaration with
   optional folder hints. Use explicit, known filter mismatches to rule out
   connections. Treat unspecified hints as potential matches. Define what the
   hints mean against actual event payloads and project mailbox settings before
   finalizing the contract.
3. Preserve legacy `emitsHandoffs` imports and runtime behavior. Decide the
   canonical representation, precedence when both forms appear, and versioning
   before migration. Update workflow validation, import/export, and schema
   documentation together when the format ships.

Connected components are a candidate for optional list grouping. Exact sort and
group controls, storage shape, and layout details remain open. Persisted named
groups and direct edge rewiring are deferred.

## Verification before shipping

- Test derivation across projects with explicit, legacy, and live scopes, plus
  manual eligibility, disabled nodes, and project switches. Include isolated
  nodes, unmatched outputs, fan-in, fan-out, and cycles.
- Verify B → C from a handoff and B → A only after adding the commit declaration
  in the example above. Cover conditional handoffs, required flags, multiple
  condition sets, and project-limited architecture review. Check matching,
  mismatching, and unspecified filters for declared commit and email outputs.
- Exercise legacy workflow round trips, conditional handoff preservation, and
  scheduler regression checks. Verify that saving, changing, or removing a
  declared output changes only the rendered topology and saved metadata.
- Exercise editing from both panes, selection of the shared project, and list
  access to out-of-project definitions. Test large lists and branched graphs,
  keyboard access, and live resizing with internal scrolling. Follow the
  [desktop UI verification rules](../AGENTS.md) at 100%, 140%, and 150% zoom,
  including the native minimum and wide, short windows.
