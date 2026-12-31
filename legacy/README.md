# Legacy implementations

[`autopush/`](autopush/) contains the standalone shell application that
preceded GitCerberus. Its callers are the installed CLI and the systemd user
units it generates. The GitCerberus desktop build and runtime are independent
of these scripts.

| Entry point | Responsibility |
| --- | --- |
| [`install.sh`](autopush/install.sh) and [`uninstall.sh`](autopush/uninstall.sh) | Manage the per-user CLI wrapper and installed script tree. |
| [`bin/autopush`](autopush/bin/autopush) | Dispatches CLI commands for repository registration, listing, status, setup, startup, and removal. |
| [`bin/setup-systemd.sh`](autopush/bin/setup-systemd.sh) | Generates per-repository systemd user services and optional timers. The CLI delegates startup and status commands to [`enable-startup.sh`](autopush/bin/enable-startup.sh), [`disable-startup.sh`](autopush/bin/disable-startup.sh), and [`status.sh`](autopush/bin/status.sh). |
| [`bin/watch-and-sync.sh`](autopush/bin/watch-and-sync.sh) and [`bin/git-commit-push.sh`](autopush/bin/git-commit-push.sh) | The watcher debounces file changes before invoking the commit and push worker. The generated oneshot service also calls that worker directly. |
| [`bin/lib/autopush-common.sh`](autopush/bin/lib/autopush-common.sh) | Owns shared configuration and state paths, unit naming, and protected-branch rules. |

The [roadmap](../docs/roadmap.md) points here for behavioral reference. An
inventory for any future removal needs to include installed wrappers, user
unit files, and local configuration as well as repository references.
