# Agent coordination

A **plan** lets several agents carry out one large piece of work. A coordinator
assigns its tasks, an implementer does each one, and a reviewer checks every
change. The roles are set up once for every project.

A **checkpoint** is one change submitted for review. Plans create theirs
automatically. You can also submit one by hand, without a plan. Both are
recorded per project, separately from automation history.

[coordination.rs](../src-tauri/src/coordination.rs) owns the record.
[Handoffs](handoffs.md) carry each step, and the scheduler dispatches them like
any other handoff. Accounts, models, conversations, retries and usage limits
stay with their current owners.

## Run a plan

1. Discuss the work with the project's Architect and ask for a plan. It saves a
   draft by following [Write a plan](plans.md). You can also write one yourself:
   open **Automation → Plan**, choose the project and select **New plan**.
2. Review the draft: the text, the tasks, what each depends on and the commands
   that check it. Cerberus runs those commands on your machine.
3. Choose one model each for the coordinator and the reviewer. List the models
   implementers may use. Leave reasoning on **Any** to let the coordinator
   choose it for each task.
4. Select **Start**. The plan begins at the project's current commit.

Cerberus then repeats these steps, one task at a time:

1. The coordinator picks a ready task, a listed model and an effort, and adds
   instructions. Cerberus refuses a task whose dependencies are not accepted
   and a model that is not listed.
2. A new implementer works in its own worktree, starting from all accepted work.
3. Cerberus commits the result and runs the task's checks on exactly that
   commit. Failed checks go back to the implementer.
4. The reviewer judges the change. Findings go straight back to the
   implementer, which keeps its conversation until the task is settled.
5. The coordinator hears about accepted work, and about anything the
   implementer cannot settle: a blocked task or review, no change at all, or
   four rounds without approval.

The plan pauses and notifies you when the coordinator has a question or reports
that the work is complete. Write your answer on the plan and select **Resume**.
Three unusable answers in a row from the coordinator also pause it.

Completed work is on a new branch, `plan/PLAN_ID`. Your own branches are never
changed. Merge it when you are satisfied:

```bash
git merge --no-ff plan/PLAN_ID
```

`--no-ff` makes a merge commit, which starts the project's own commit
automations, such as Review and Publish. They ignore the commits inside a plan.

| State | What happens |
| --- | --- |
| Draft | Nothing runs. Only a draft can be deleted. |
| Running | The roles work. A project runs one plan at a time. |
| Paused | Runs in progress finish, and the next step waits. You can change the text, tasks and models. |
| Finished | Waiting steps are withdrawn. The plan stays as a record and cannot be reopened. |

The roles are the automations listed on the same tab. Edit their prompts there.
A change applies to every plan. The coordinator and the reviewer keep one
conversation per plan. The plan's record holds the tasks, assignments and
results, so an agent that starts over can continue from it.

An agent can draft and revise a plan, but only you can start, pause, answer or
finish one.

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
can hold up to 1 MB of UTF-8 text. A checkpoint submitted this way never belongs
to a plan, and the plan roles ignore it.

## Set up project roles without a plan

Plans need no setup. Use this only for a project that should review every
checkpoint the same way. These automations also receive the checkpoints of a
running plan, so do not use both in one project.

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

Records are in `coordination/PROJECT_ID` in the app data directory, with plans in
its `plans` folder, and have no expiry. Run the `coordination` tests in `src-tauri` after changing them.
