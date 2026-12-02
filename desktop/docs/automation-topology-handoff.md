# Architect handoff for automation topology

Start with a read-only project graph derived from current saved definitions.
That gives the list and graph a shared model to verify before the Potential
outputs editor introduces a new persisted format. The accepted design and
verification requirements are in the [automation topology decision](automation-topology.md).

## Share the routing evidence

Use the project scope and condition-set helpers in
[automationDefinition.ts](../src/lib/automationDefinition.ts). Extract the
structured producer and consumer evidence from
[handoffNames.ts](../src/lib/handoffNames.ts) so the graph and pairing warnings
can use the same facts. Keep the originating condition set on each edge and
use the manual-run eligibility path when deciding whether a manual automation
belongs in a project's graph.

Use `architecture-reviewed` as the first end-to-end fixture. A producer with
architecture review, a qualifying approval output, and a project limit should
have a potential connection only inside that limit. The generated payload has
no trigger flags, so a consumer requiring a flag needs another compatible
producer. This fixture exercises project scope, generated outputs, and the
difference between a configured connection and a completed run.

## Introduce output declarations after graph verification

Derive the first graph directly from existing `emitsHandoffs` definitions.
Before adding Potential outputs to the editor or workflow schema, decide how
import handles a file that supplies both representations. Test that decision
against legacy round trips, including conditional outputs and unchanged names.
For commit and email declarations, verify at the scheduler boundary that a
graph edit changes neither execution eligibility nor event dispatch. The
[stability implementation notes](stability.md#implementation-notes) describe
the current definition and execution boundaries.
