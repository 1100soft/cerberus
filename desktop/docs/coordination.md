# Agent coordination

An implementer submits a checkpoint once. A reviewer automation receives the
exact change, and a coordinator automation receives the verdict. Checkpoints
are recorded per project, separately from automation history.

[coordination.rs](../src-tauri/src/coordination.rs) owns the record.
[Handoffs](handoffs.md) carry each step, and the scheduler dispatches them like
any other handoff. Accounts, models, conversations, retries and usage limits
stay with their current owners.

## Submit a checkpoint

Send JSON to the installed app's executable. The app does not need to be
running: it picks up waiting checkpoints when it starts.

```bash
gitcerberus --cerberus-checkpoint APP_DATA_DIRECTORY <<'JSON'
{"action": "submit", "checkpoint": {
  "id": "a4-routing", "base": "main", "commit": "HEAD",
  "brief": "Extract routing. Behavior must not change.",
  "checks": "cargo test: 316 passed"}}
JSON
```

Run it from the worktree that holds the change, or name that folder in
`workspace`. Cerberus finds the project that owns the worktree. Names such as
`HEAD` resolve in the worktree.

| Field | Meaning |
| --- | --- |
| `id` | 1–64 lowercase letters, digits or hyphens. Reuse it when resubmitting. |
| `base` | The commit the change starts from |
| `commit` or `patch` | The commit that holds the change, or a patch file for uncommitted work. A patch must apply to `base`. |
| `brief`, `checks` | What to review, and the checks that were run with their results |
| `conversation` | The implementer's conversation, as `{"provider", "id"}`. Filled in when the command runs inside Codex or Claude Code. |
| `runId` | Optional implementer automation run |

`{"action": "show", "id": "a4-routing"}` prints one checkpoint and
`{"action": "list"}` prints all of them, most recently changed first. A change
can hold up to 1 MB of UTF-8 text.

## Set up the roles

Create two ordinary automations for the project, each with the model and
account that suits its role:

1. **Reviewer.** Trigger on the `checkpoint-ready` handoff and emit
   `checkpoint-reviewed`. The payload holds the patch, brief, checks, earlier
   findings and the response format.
2. **Coordinator.** Trigger on `checkpoint-reviewed`. Require the `accepted`,
   `revise` or `blocked` flag to listen for one outcome.

Turn on **Keep one conversation** to keep one conversation per project for a
role, and describe what to do at each later event in **Follow-up prompt**.
Those conversations appear in conversation history. See
[persistent agents](persistent-agents.md) for the details.

The reviewer writes its verdict to a handoff file, so its automation needs edit
access. Grok works as a reviewer through Cursor in edit mode. Cursor's read-only
mode cannot write the file.

Include the original evidence in `brief`, such as the failing log. The reviewer
sees only the checkpoint, so it cannot question an assignment without it.

## Follow the implementers

An implementer that works in a linked worktree appears in the project's
conversation history, and the project shows as working while it is active. Its
conversation stays there after the worktree is removed, if Cerberus listed it
while the worktree existed.

- Work in a linked worktree does not hold automations that wait for the project
  folder to be idle, so the reviewer can start while implementers continue.
- To reply to an implementer, continue its conversation in the worktree.
- Conversations started in the Cursor editor are included. Cursor agents started
  outside the editor and Cerberus are listed for the project folder only.
- A Codex or Claude session that writes nothing for 10 minutes stops showing as
  working until its next message.

## Guarantees

- The record is saved before the command succeeds. An interrupted step resumes
  at the app's next handoff cleanup, and resubmitting resumes it immediately.
- Submitting the same change again queues nothing. A different change becomes
  the next revision and withdraws a review that has not started.
- A verdict must name the checkpoint, revision and SHA-256 digest. Anything
  else fails the reviewer's run, which can be retried.
- A late verdict on a replaced revision is recorded and not forwarded.
- A `blocked` verdict can be followed by another review. `accept` and `revise`
  are final for their revision.
- A verdict grants no authority to integrate or publish.

Records are in `coordination/PROJECT_ID` in the app data directory and have no
expiry. Run the `coordination` tests in `src-tauri` after changing them.
