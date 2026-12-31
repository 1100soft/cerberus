# A4 automatic Architect enqueue input checkpoint

The detached implementation worktree is `../cerberus-a4-enqueue` at
`f9eec47ae8b7151093537b7f69318821def11d33`. The accepted source baseline is
`../cerberus-a4-dispatch` at the same HEAD with its tracked and untracked
overlay. It includes the accepted dispatch checkpoint
`6062012ac0acfbc3b9a22994bfc13d6889955fc2ad5789384de8a87c6dd16625`.
The baseline hashes for `savedPrompts.ts` and `architectQueue.ts` are
`1656b38c8f13a0c0bc468604569e2daf6a8df9a17aa4515190f78f0d4922628e` and
`d044768543b21cf9ce96b16dc3134347585c79dd3c2eb18f73edaaee16fd8607`.

Scoped patch `../cerberus-a4-enqueue-checkpoint.diff` has SHA‑256
`f33a7014ded9404940b594704335286fef7ea076a9d5ccf2dc9b55fafb7d4c34`.
It passed forward apply checks in the retained and main worktrees, a
reverse apply check in the isolated worktree, and whitespace checks.

`architectQueue.ts` prepares the automatic turn snapshot from selected
evidence. A matching commit event takes precedence over other event
values, with independent fallback for branch and SHA. The scheduler
captures workflow revision and tied handoff evidence before account
resolution. The account promise, stale row and definition checks, key
and durable enqueue transaction, pending-row deletion, and receipt
handling remain at their original call sites. Manual turns, account
policy, native guards, and the previously identified races are outside
this extraction.

Baseline and final automation contracts passed two tests. Conversation
recovery reports matched. Mocked native delivery returned identical
results with 15 native and 28 mocked model calls. Handoffs returned
identical ordered outcomes with five claims, five finishes and nine
calls. An ad hoc before/after comparison covered 225 input combinations
using the extracted helper and original event selection expressions.
The handoff fixture reused the running Vite server with exact staged
sources and isolated browser data. No native source, fixtures, or live
settings changed.

The final production build passed dropdown and stylesheet checks, TypeScript
and Vite. Existing Vite dynamic-import and chunk-size warnings persisted.


## Coordinator acceptance

Grok accepted the exact checkpoint through the pilot. Sol received that
verdict and identified the remaining enqueue transaction as the next
slice. The applied source matches the reviewed worktree. Conversation
recovery and mocked native delivery dispatch passed on the integrated tree.
The next slice preserves the durable enqueue and identity-checked transfer
order. The pending dispatch races remain separate functional follow-ups.
