# GitCerberus implementation roadmap

## Now — foundation

- [x] Tauri 2, React, and TypeScript project structure
- [x] Initial SQLite migration and device-local repository binding
- [x] Repository import, status parsing, snapshots, and mutation serialization
- [x] Searchable, filterable, reorderable repository dashboard
- [x] Identity display and repository Git-author mismatch detection
- [x] Safe command boundary for routine Git actions
- [ ] Identity CRUD and assignment UI
- [ ] Device-specific VS Code and browser-profile binding UI

## MVP completion

- Diff and file-level stage/unstage/commit surfaces
- Branch list/create/checkout/delete
- Tray lifecycle and native notifications on all supported platforms
- Interval-fetch automation, remote-change detection, and execution history
- Non-secret settings export/import
- Integration fixtures covering remotes, spaces, Unicode, concurrency, and identity isolation

## Later

- Account-aware hosted status adapters
- Cross-device logical configuration sync
- Worktrees and advanced Git operation UI
- Additional editors, browser adapters, saved searches, and repository groups

The former auto-push behavior should only return as an explicit, opt-in data-driven automation action with protected-branch safeguards and visible execution history.

Its complete pre-Tauri implementation is retained together under
`legacy/autopush/` for behavioral reference.


## Deferred proposal · Project-scoped agent coordination

In progress since January 2027, after the
[refactoring programme](../desktop/docs/refactoring/README.md).

- [x] Durable checkpoints, the submit command, and verdicts bound to the exact
  change. See [Agent coordination](../desktop/docs/coordination.md).
- [x] Implementers in linked worktrees shown in conversation history, with
  their working status
- [ ] Coordination timeline with links to each conversation
- [ ] Submitting from the GUI, and setting up roles in one step
- [ ] Holding new assignments while an account is at its usage limit

The rest of this section is the original proposal.

A project can assign separate implementer, reviewer, and coordinator roles.
When an implementer reaches a checkpoint, they submit it once. The reviewer
receives the exact change and returns a verdict. The coordinator records the
outcome and prepares the next assignment or surfaces a decision for the user.
Model and account selection are explicit per role. The pilot uses Grok for
independent review from a different model family and GPT‑6.2 Sol at Medium
for coordination. Resuming a dedicated conversation is useful where the
provider supports it and Cerberus can verify the same session and context.

### What the pilot established

The temporary relay polls an inbox about once a minute. It verified and
forwarded a real A4 patch for Grok review and delivered the acceptance to Sol.
Empty polls make no model calls, but each writes an ordinary automation
run. The first direct app run also exposed Cursor workspace trust and exact
retry constraints. The working pilot uses the installed Cursor CLI with a
pinned session in an explicitly trusted worktree. It validates the patch
digest and the verdict before sending the handoff. The successful real
review used an inline verified diff after attempts that asked the reviewer
to inspect an external patch file produced no usable verdict.

### Proposed integration

- Give implementers a project-scoped submit command and a GUI entry point
  backed by the same operation. Persist the submission before acknowledging
  it, then wake the intended reviewer through a dedicated handoff. Use the
  existing project-and-name wakeup pattern in
  [the scheduler](../desktop/src/lib/savedPrompts.ts). Today app-published
  handoffs wake matching consumers promptly, while periodic reconciliation
  covers disk arrivals and missed signals. Use reconciliation for startup
  and recovery, with no recurring shell run for ordinary ingress.
- Bind each review to the project, checkpoint ID, base, and exact commit or
  patch digest, with references to the brief and verification results.
  Validate the verdict against that identity. Coalesce duplicate submissions
  and invalidate a verdict when the reviewed snapshot changes. Retain the
  evidence needed to inspect or retry an interrupted step.
- Keep a coordination timeline for submissions, verdicts and decisions.
  Link individual run logs from it. Each implementer and reviewer
  conversation must appear in Cerberus conversation history. Link an
  implementer conversation from its assignment and checkpoint, and a
  reviewer conversation from its review entry. Preserve each agent's
  role, provider, session and transcript, along with the checkpoint
  evidence behind each finding. Keep empty queue checks
  out of ordinary automation history and pass compact references to prior
  decisions in model context.
- Reuse native account, checkout, session, handoff and recovery boundaries.
  Keep the implementer, reviewer and coordinator permissions distinct.
  Treat diffs and agent output as evidence. User authority governs
  integration, publication and changes to live configuration. Pause new
  assignments when the assigned account reports a usage limit, preserve
  queued work and surface what is waiting.
- Once refactoring is complete, decide the submission contract, ownership
  of the durable inbox and timeline, and provider-specific trust and resume
  behavior. Verify immediate dispatch, project isolation, exact-digest
  matching, duplicate submission, stale verdicts, restart between each
  transition, output format failures, and quota pauses. Check that idle
  reconciliation creates no automation runs and that the helper can submit
  and inspect a checkpoint without a GUI. With multiple implementers,
  verify that each assignment, checkpoint and review opens the correct
  conversation from the coordination timeline, and that those conversations
  remain discoverable in history after restart.
