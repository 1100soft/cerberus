# Independent assignment — inexpensive recurring maintenance

Suggested agent: GPT-6 Luna Extra High for audit, prompt/script and notification
changes. Escalate substantive native Git/receipt changes to GPT-6.2 Sol Medium.
Can begin immediately; coordinate any shared scheduler changes.

Autosave and Commit reminder together accounted for 148 retained runs.
They already use no inference. Improvement here targets Git/network work,
notification fatigue and avoidable failure-correction calls.

- The configured Autosave script already compares the constructed tree with the
  remote autosave commit tree and exits on equality, after remote operations.
  Inspect the cost and correctness of moving a local unchanged-tree check
  earlier, using verified cached state that is invalidated on remote/ref/lease
  changes. Preserve lease protection, isolated index, ignored-file behavior
  and local unpushed snapshots if introducing local-first backup.
  Retrying a deferred remote backup must not lose the most recent intent.
  Avoid adding network probes to every local file event. Test remote deletion,
  competing devices, unchanged data, actual change, no remote and offline restart.
- savedPrompts.ts already uses lastTriggeredCounts per automation/project and
  HEAD to suppress reminders until changeCount growth reaches another threshold.
  Audit composite and non-composite paths, persistence across restart, event
  storms and reset behavior. Extend the existing baseline/quiet interval only
  where duplication remains. Preserve user-defined thresholds and independent
  project contexts. Test restart with unchanged working tree, changed HEAD,
  increasing/decreasing count, and new actual changes.
- CI pass is a notification automation; existing enablement is already a user
  opt-out. Check for duplicates or empty content and keep legitimate settings.
  Do not introduce another global toggle for the same behavior.

Use disposable repositories and existing fixture harnesses. No live config
changes. Run npm run build, check-saved-prompts.py and relevant automation/CI
fixtures; script syntax and isolated Git tests if changing Autosave.
Document measured effects and route transient failures through Batch 3's
recovery contract once available.
