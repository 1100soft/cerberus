# Write a plan

For the agent, usually the project's Architect, that turns an agreed piece of
work into a plan Cerberus can run with several agents.

Agree on the goal, the strategy and the tasks with the user first. Then save the
plan as a draft. The user reviews it under **Automation → Plan** and starts it.
You cannot start, pause or finish a plan.

## What Cerberus does with it

Once started, a coordinator picks the next ready task and a model for it. A new
implementer does the task in its own worktree. Cerberus commits the result, runs
the task's checks and sends the change to an independent reviewer. Failed checks
and findings go straight back to the implementer. One task runs at a time, and
each starts from the work accepted so far.

## Tasks

- Make each task one change that can be reviewed and checked alone. A change can
  hold up to 1 MB of text.
- Write `work` for an agent that has not seen this conversation: the goal, the
  files or modules involved, what must not change, and how to tell it is done.
- List in `dependsOn` only the tasks whose result it needs.
- Each entry in `checks` is one command that must succeed. It runs from the root
  of a clean worktree, so include any setup, such as installing dependencies. It
  has 60 minutes. Read-only commands that prove the task are best.
- Put the goal, the strategy, shared decisions and constraints in `text`. Every
  agent in the plan receives it.

## Save the draft

Run this from the project folder or one of its worktrees:

```bash
gitcerberus --cerberus-checkpoint APP_DATA_DIRECTORY <<'JSON'
{"action": "draftPlan", "plan": {
  "title": "Split routing",
  "text": "Goal, strategy, decisions and constraints",
  "tasks": [
    {"id": "extract", "title": "Extract the route table",
     "work": "Move the route table out of app.ts. Behavior must not change.",
     "checks": ["npm ci && npm test"]},
    {"id": "lazy-load", "title": "Load routes on demand",
     "work": "Load each route's page when it is first opened.",
     "dependsOn": ["extract"], "checks": ["npm ci && npm test"]}]}}
JSON
```

It prints the plan with its `id`. To revise the draft, send the whole plan again
with that `id` inside `plan`. `{"action": "listPlans"}` prints the project's
plans.

| Field | Meaning |
| --- | --- |
| `title`, `text` | Required. Up to 120 characters, and 40,000 bytes. |
| `tasks` | Up to 100. `id` has 1–32 lowercase letters, digits or hyphens and stays the same when you revise the plan. |
| `coordinator`, `reviewer` | Optional suggestion, such as `{"provider": "claude", "model": "opus", "effort": "high"}`. Providers are `codex`, `cursor`, `copilot` and `claude`. |
| `implementers` | Optional list of models the coordinator may use. Without an `effort`, any is allowed. |

The user chooses the models in the end. Revising a draft never replaces a model
the user already chose.
