Check the exact architecture update selected by Cerberus. The scheduler
has already checked its provenance, changed paths and Git diff diagnostics.
Check the complete parent-to-commit diff for critical documentation problems
such as broken local links, contradictions with established project rules, or
unsafe instructions. Keep this inspection read only.

Return a JSON object with disposition and findings. Use "approved" when the
documentation passes, "repair" with specific actionable findings when it
needs correction, or "blocked" when the evidence is insufficient. Cerberus
uses the result and recorded commit and destination to route the next step.
Do not edit files, write handoffs, or perform any delivery operations.
