# A4 automatic Architect dispatch checkpoint

The detached implementation worktree is `../cerberus-a4-dispatch` at
`f9eec47ae8b7151093537b7f69318821def11d33`. Its accepted source baseline is
the retained `../cerberus-a4` worktree at the same HEAD with the accepted
F1–A3 and pending Architect source in `cerberus-a4-base.diff`, its untracked
refactoring files and modules, and the accepted `cerberus-a4-checkpoint.diff`.
The baseline `savedPrompts.ts` has SHA‑256
`39a6168426ad92eeb756470260201d47d61d7098926e9e0711309a5e895e1c02`.

Apply `../cerberus-a4-dispatch-checkpoint.diff` to that accepted baseline.
SHA‑256 is `6062012ac0acfbc3b9a22994bfc13d6889955fc2ad5789384de8a87c6dd16625`.
Forward apply checks passed against the retained and main worktrees. Reverse
apply and whitespace checks passed in the isolated worktree.

The dispatcher now lives in `desktop/src/lib/architectAutomationDispatch.ts`.
It receives the shared job lookup, producer readiness predicate, and runner
as callbacks, preserving the direction of ownership. The dispatcher checks
the revision and enablement before reserving the lease. It then preserves the
exact handoff lookup, retained check, producer and delivery base gates, claim,
and runner invocation order. The exact project and run log still governs
acknowledgement, and the lease is released in the same finally block.
`savedPrompts.ts` keeps the runner adapter and queue registration. The stored
queue, account binding, tick enqueue and session reuse are unchanged. The
inherited post-await revision and claim retention races remain separate.

Baseline and final automation contracts passed 2 tests. Native delivery
dispatch returned identical results with 15 native and 28 mocked model calls.
Handoffs returned identical ordered results with 5 claims, 5 finishes and 9
calls. Architect UI returned identical passing checks at 100, 140 and 150
percent zoom. Final conversation recovery and production build passed.
The UI and handoff fixtures reused the running Vite server, served exact staged
sources and used temporary XDG directories. Initial assertions passed, but
three wrapper invocations hit a Mesa cache teardown race. Reruns with the
Mesa shader cache disabled exited cleanly. Build and test logs are retained
with this note. No native source, fixture source or live settings changed.


## Coordinator acceptance

Grok accepted the exact checkpoint through the pilot. Its verdict covers
definition and lease checks, handoff claim ordering, and acknowledgement
from the exact durable run log. The review relied on the recorded fixtures.

The scoped patch is integrated in the main working tree. Both source files
match the reviewed worktree. The automation contracts and mocked native
delivery dispatch checks passed on the integrated tree, with 15 native and
28 mocked model calls. The pilot coordinator run completed with a generic
completion response. The next assignment follows from the accepted A4
brief and the recorded Grok verdict.

Next, extract automatic Architect input preparation before changing account
resolution, queue persistence or session ownership. Preserve the revision
and account capture order, stale-row recheck, and exact transfer transaction.
Keep inherited dispatch races in separate follow-ups. The
[A1–A4 review](a1-a4-review-handoff.md) resolved the revision and claim races.
